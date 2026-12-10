import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';
import ru from '@/messages/ru.json';
import kk from '@/messages/kk.json';

const PROTECTED_PREFIXES = ['/dashboard', '/materials', '/videos', '/library', '/problems', '/review', '/subjects', '/full-practice', '/progress', '/settings', '/practice', '/admin', '/onboarding', '/diagnostic', '/weekly', '/teacher', '/join-class', '/join', '/visualization'];
const AUTH_FETCH_TIMEOUT_MS = 4_000;

export function isProtectedPath(pathname: string): boolean {
  const pathWithoutLocale = pathname.replace(/^\/(ru|kk)/, '') || '/';
  return PROTECTED_PREFIXES.some((prefix) => pathWithoutLocale.startsWith(prefix));
}

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: {
        fetch(input: RequestInfo | URL, init?: RequestInit) {
          const timeout = AbortSignal.timeout(AUTH_FETCH_TIMEOUT_MS);
          const existing = init?.signal ?? (input instanceof Request ? input.signal : undefined);
          const signal = existing ? AbortSignal.any([existing, timeout]) : timeout;
          return fetch(input, { ...init, signal });
        },
      },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const { data: { user }, error } = await supabase.auth.getUser();

  // Парсим путь без locale префикса
  const pathname = request.nextUrl.pathname;
  const isProtected = isProtectedPath(pathname);

  if (isProtected && !user) {
    const locale = pathname.match(/^\/(ru|kk)/)?.[1] ?? 'ru';
    const status = error?.status ?? 0;
    if (isAuthRetryableFetchError(error) || status === 429 || status >= 500) {
      // Keep protected data private and let the browser retry with its existing session.
      const messages = locale === 'kk' ? kk : ru;
      return new NextResponse(messages.auth.temporarilyUnavailable, {
        status: 503,
        headers: {
          'Cache-Control': 'private, no-store',
          'Content-Type': 'text/plain; charset=utf-8',
          'Retry-After': '5',
          Vary: 'Cookie',
        },
      });
    }
    const url = request.nextUrl.clone();
    url.pathname = `/${locale}/login`;
    url.search = '';
    // Keep the requested page (for example a class join link) through Google sign-in.
    const requested = `${pathname}${request.nextUrl.search}`;
    if (requested !== `/${locale}/dashboard`) url.searchParams.set('next', requested);
    return NextResponse.redirect(url);
  }

  if (isProtected) {
    response.headers.set('Cache-Control', 'private, no-store, max-age=0');
    response.headers.append('Vary', 'Cookie');
  }

  return response;
}
