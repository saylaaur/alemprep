import { AuthApiError, AuthInvalidJwtError, AuthRetryableFetchError, AuthSessionMissingError } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { isProtectedPath, updateSession } from './middleware';

const { getClaims, getUser } = vi.hoisted(() => ({ getClaims: vi.fn(), getUser: vi.fn() }));
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth: { getClaims, getUser } }) }));

describe('isProtectedPath', () => {
  it('protects teacher, class join and graph routes in both languages', () => {
    for (const locale of ['ru', 'kk']) {
      for (const route of ['/teacher', '/teacher/groups/example', '/join-class', '/visualization']) {
        expect(isProtectedPath(`/${locale}${route}`)).toBe(true);
      }
    }
  });
  it('protects weekly tests after removing the locale prefix', () => {
    expect(isProtectedPath('/ru/weekly')).toBe(true);
    expect(isProtectedPath('/kk/weekly')).toBe(true);
  });

  it('does not treat the public landing page as private', () => {
    expect(isProtectedPath('/ru')).toBe(false);
  });
});

describe('updateSession', () => {
  it('passes a signed practice session without another remote user lookup in the proxy', async () => {
    getClaims.mockResolvedValueOnce({ data: { claims: { sub: 'student-id' } }, error: null });
    getUser.mockResolvedValueOnce({ data: { user: null }, error: new AuthRetryableFetchError('Auth unavailable', 503) });

    const response = await updateSession(new NextRequest('https://example.test/kk/practice/topic/fractions'));

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('private');
    expect(getUser).not.toHaveBeenCalled();
  });

  it.each([
    ['kk', new AuthRetryableFetchError('Socket closed', 0), 'Кіру қызметі уақытша қолжетімсіз'],
    ['ru', new AuthApiError('Auth database unavailable', 500, 'unexpected_failure'), 'Сервис входа временно недоступен'],
    ['ru', new AuthApiError('Too many requests', 429, 'over_request_rate_limit'), 'Сервис входа временно недоступен'],
  ] as const)('returns a retryable response for a transient Auth failure in %s', async (locale, error, message) => {
    getClaims.mockResolvedValueOnce({ data: null, error });
    const response = await updateSession(new NextRequest(`https://example.test/${locale}/practice`));
    expect(response.status).toBe(503);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('Retry-After')).toBe('5');
    expect(await response.text()).toContain(message);
  });

  it.each([new AuthSessionMissingError(), new AuthInvalidJwtError('Invalid JWT signature')])('keeps the class link through login without a verified session', async (error) => {
    getClaims.mockResolvedValueOnce({ data: null, error });
    const response = await updateSession(new NextRequest('https://example.test/kk/join?code=synthetic'));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://example.test/kk/login?next=%2Fkk%2Fjoin%3Fcode%3Dsynthetic');
  });
});
