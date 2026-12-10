import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeClient, type FailPoint, type Store } from '@/lib/supabase/testing/in-memory-db';
import { AI_DAILY_LIMIT } from '@/lib/assistant';
import { BANK } from '@/lib/problems/bank';

/** askTutor против in-memory «Supabase» и мока Anthropic — без сети. */

const h = vi.hoisted(() => ({ store: {} as Store, failOnce: null as FailPoint | null, createSpy: vi.fn(), userId: 'U1' as string | null }));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => {
    const client = makeClient(h);
    if (h.userId === null) return { ...client, auth: { getUser: async () => ({ data: { user: null }, error: null }) } };
    return client;
  },
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => makeClient(h) }));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class MockAnthropic {
    messages = { create: h.createSpy };
  },
}));

import { askTutor } from './actions';

const item = BANK.find((it) => it.kind === 'single' && it.kk)!;

beforeEach(() => {
  h.store = { ai_usage: [], ai_global_usage: [], tutor_answers: [] };
  h.failOnce = null;
  h.userId = 'U1';
  h.createSpy.mockReset();
  h.createSpy.mockResolvedValue({ content: [{ type: 'text', text: 'Вспомни формулу.' }], usage: { input_tokens: 100, output_tokens: 50 } });
  process.env.ANTHROPIC_API_KEY = 'test-key';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
});

describe('askTutor', () => {
  it('answers, caches the answer and counts the request', async () => {
    const res = await askTutor({ problemId: item.id, mode: 'hint', locale: 'ru', answered: false });
    expect(res).toEqual({ ok: true, answer: 'Вспомни формулу.', remaining: AI_DAILY_LIMIT - 1, cached: false });
    expect(h.store.tutor_answers).toHaveLength(1);
    expect(h.store.tutor_answers[0]).toMatchObject({ problem_id: item.id, locale: 'ru', mode: 'hint' });
    expect(h.createSpy).toHaveBeenCalledTimes(1);
  });

  it('serves a repeated question from the cache without calling the model', async () => {
    await askTutor({ problemId: item.id, mode: 'hint', locale: 'ru', answered: false });
    h.userId = 'U2';
    const res = await askTutor({ problemId: item.id, mode: 'hint', locale: 'ru', answered: false });
    expect(res).toMatchObject({ ok: true, cached: true, answer: 'Вспомни формулу.' });
    expect(h.createSpy).toHaveBeenCalledTimes(1);
    expect(h.store.tutor_answers[0].hits).toBe(1);
  });

  it('keeps the correct answer out of the model context for a hint', async () => {
    await askTutor({ problemId: item.id, mode: 'hint', locale: 'kk', answered: false });
    const ctx = h.createSpy.mock.calls[0][0].messages[0].content as string;
    expect(ctx).not.toContain('Верный ответ');
    expect(h.createSpy.mock.calls[0][0].system).toContain('казахском');
  });

  it('stops at the daily limit before calling the model', async () => {
    h.store.ai_usage = [{ user_id: 'U1', usage_date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty' }).format(new Date()), count: AI_DAILY_LIMIT }];
    const res = await askTutor({ problemId: item.id, mode: 'hint', locale: 'ru', answered: false });
    expect(res).toEqual({ ok: false, error: 'daily-limit' });
    expect(h.createSpy).not.toHaveBeenCalled();
  });

  it('rejects unknown problems, bad modes, long questions and explain before answering', async () => {
    expect(await askTutor({ problemId: 'nope', mode: 'hint', locale: 'ru', answered: false })).toEqual({ ok: false, error: 'not-found' });
    expect(await askTutor({ problemId: item.id, mode: 'cheat', locale: 'ru', answered: false })).toEqual({ ok: false, error: 'invalid-input' });
    expect(await askTutor({ problemId: item.id, mode: 'ask', locale: 'ru', answered: false, question: 'x'.repeat(301) })).toEqual({ ok: false, error: 'invalid-input' });
    expect(await askTutor({ problemId: item.id, mode: 'explain', locale: 'ru', answered: false })).toEqual({ ok: false, error: 'invalid-input' });
    expect(h.createSpy).not.toHaveBeenCalled();
  });

  it('requires a signed-in student', async () => {
    h.userId = null;
    expect(await askTutor({ problemId: item.id, mode: 'hint', locale: 'ru', answered: false })).toEqual({ ok: false, error: 'unauthenticated' });
  });

  it('reports unavailable without an API key and does not spend the quota', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    expect(await askTutor({ problemId: item.id, mode: 'hint', locale: 'ru', answered: false })).toEqual({ ok: false, error: 'unavailable' });
    expect(h.store.ai_usage).toHaveLength(0);
  });
});
