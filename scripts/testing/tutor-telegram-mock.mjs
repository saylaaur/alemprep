import { appendFileSync } from 'node:fs';

const log = process.env.TUTOR_TELEGRAM_FIXTURE_LOG;
if (process.env.APP_ENV !== 'pilot-staging' || !log) throw new Error('Telegram mock requires staging');

const originalFetch = globalThis.fetch;
let rateLimited = false;
globalThis.fetch = (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== 'api.telegram.org') return originalFetch(input, options);
  if (url.pathname !== '/botsynthetic:staging/sendMessage' || typeof options?.body !== 'string') {
    throw new Error('Unexpected Telegram request in staging');
  }
  const message = JSON.parse(options.body);
  const limit = !rateLimited && message.text.includes('<b>Жаңа үй тапсырмасы</b>');
  if (limit) rateLimited = true;
  appendFileSync(log, JSON.stringify({ ...message, status: limit ? 429 : 200 }) + '\n');
  return Promise.resolve(limit
    ? Response.json({ ok: false, parameters: { retry_after: 75 } }, { status: 429 })
    : Response.json({ ok: true, result: { message_id: 1 } }));
};
