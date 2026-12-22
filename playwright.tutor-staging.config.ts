import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: ['tutor-attendance.spec.ts', 'tutor-board.spec.ts', 'tutor-homework.spec.ts', 'tutor-notifications.spec.ts', 'tutor-pilot.spec.ts', 'tutor-recording.spec.ts'],
  timeout: 90_000,
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:3001', ...devices['Desktop Chrome'] },
  webServer: {
    command: 'npm run start -- --hostname 127.0.0.1 --port 3001',
    url: 'http://127.0.0.1:3001/ru/login',
    timeout: 90_000,
    reuseExistingServer: false,
  },
});
