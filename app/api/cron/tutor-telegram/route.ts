import { setTimeout as pause } from 'node:timers/promises';
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { safeEqual, sendTelegramMessage, telegramConfigured, tutorTelegramEnabled } from '@/lib/telegram/bot';
import { tutorTelegramDeliveries, tutorTelegramMessage } from '@/lib/telegram/tutor-notifications';

export const maxDuration = 60;
const messagesPerWave = 10;
const waveInterval = 500;

export async function POST(request: Request) {
  const auth = request.headers.get('authorization');
  const token = auth?.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!safeEqual(token, process.env.TUTOR_TELEGRAM_CRON_SECRET?.trim())) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  if (!tutorTelegramEnabled() || !telegramConfigured()) return NextResponse.json({ ok: true, skipped: true });

  const site = URL.parse(process.env.NEXT_PUBLIC_SITE_URL ?? '');
  const canUseLoopback = process.env.APP_ENV === 'pilot-staging' && site?.protocol === 'http:' && site.hostname === '127.0.0.1';
  if (!site || (site.protocol !== 'https:' && !canUseLoopback)) {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  const origin = site.origin;

  const admin = createAdminClient();
  const { data, error } = await admin.rpc('tutor_claim_telegram_deliveries_v1');
  const claims = tutorTelegramDeliveries.safeParse(data);
  if (error || !claims.success) return NextResponse.json({ ok: false }, { status: 503 });

  const report = { sent: 0, retry: 0, blocked: 0, stopped: 0, unconfirmed: 0 };
  for (let offset = 0; offset < claims.data.length; offset += messagesPerWave) {
    if (offset > 0) await pause(waveInterval);
    const wave = claims.data.slice(offset, offset + messagesPerWave);
    const { data: confirmed, error: confirmError } = await admin.rpc('tutor_confirm_telegram_claims_v1', {
      target_claims: wave.map((delivery) => delivery.claimId),
    });
    if (confirmError || !confirmed) {
      report.unconfirmed += wave.length;
      continue;
    }
    const eligible = new Set(confirmed);
    await Promise.all(wave.map(async (delivery) => {
      const message = tutorTelegramMessage(delivery, origin);
      const result = eligible.has(delivery.claimId)
        ? await sendTelegramMessage(delivery.chatId, message.text, message.button) : null;
      // Only retry a known rejection. Telegram gives no request idempotency key for an uncertain send.
      const retrySeconds = result?.ok === false ? (result.retryAfterSeconds ?? 0) : 0;
      const outcome = result?.ok ? 'sent' : result?.blocked ? 'blocked' : retrySeconds > 0 ? 'retry' : 'stopped';
      const { error: saveError } = await admin.rpc('tutor_finish_telegram_delivery_v1', {
        target_claim: delivery.claimId, outcome, retry_seconds: retrySeconds,
      });
      if (saveError) report.unconfirmed++;
      else report[outcome]++;
    }));
  }
  return NextResponse.json({ ok: report.unconfirmed === 0, ...report }, { status: report.unconfirmed === 0 ? 200 : 503 });
}
