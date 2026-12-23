import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const telegramCapture = process.env.TUTOR_TELEGRAM_FIXTURE_LOG;

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: ['tutor-attendance.spec.ts', 'tutor-board.spec.ts', 'tutor-homework.spec.ts', 'tutor-notifications.spec.ts',
    'tutor-pilot.spec.ts', 'tutor-recording.spec.ts', 'tutor-telegram.spec.ts'],
  timeout: 90_000,
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:3001', ...devices['Desktop Chrome'] },
  webServer: {
    command: 'npm run start -- --hostname 127.0.0.1 --port 3001',
    url: 'http://127.0.0.1:3001/ru/login',
    timeout: 90_000,
    reuseExistingServer: false,
    env: telegramCapture ? {
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=${pathToFileURL(resolve('scripts/testing/tutor-telegram-mock.mjs')).href}`,
      TELEGRAM_BOT_TOKEN: 'synthetic:staging',
      TELEGRAM_WEBHOOK_SECRET: 'tutor-synthetic-webhook-only',
      NEXT_PUBLIC_TELEGRAM_BOT_USERNAME: 'SyntheticAlemPrepBot',
      TUTOR_TELEGRAM_CRON_SECRET: 'tutor-synthetic-scheduler-only',
    } : {},
  },
});
