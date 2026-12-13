import { test, expect } from '@playwright/test';
import { createDbHarness, type DbHarness } from '../db/helpers';
import { loginAs } from './helpers';
import kk from '../../messages/kk.json';

let db: DbHarness | undefined;

test.afterEach(async () => {
  await db?.close();
  db = undefined;
});

test('keeps Russian and Kazakh guests in their own login locale', async ({ page }) => {
  await page.goto('/ru/dashboard');
  await expect(page).toHaveURL(/\/ru\/login$/);
  await expect(page.getByRole('button', { name: 'Войти через Google' })).toBeVisible();

  await page.goto('/kk/dashboard');
  await expect(page).toHaveURL(/\/kk\/login$/);
  await expect(page.getByRole('button', { name: 'Google арқылы кіру' })).toBeVisible();
});

test('keeps a class join link through the login redirect', async ({ page }) => {
  await page.goto('/kk/join?code=abcdefghijklmnopqrstuvwxyz012345');
  await expect(page).toHaveURL(/\/kk\/login\?next=%2Fkk%2Fjoin%3Fcode%3Dabcdefghijklmnopqrstuvwxyz012345$/);
});

test('uses a local Supabase session to enter the protected dashboard', async ({ page }) => {
  db = await createDbHarness();
  const actor = await db.actor('dashboard-access');
  await db.scalar<string>(
    "UPDATE public.profiles SET second_subject = 'physics' WHERE id = $1 RETURNING id",
    [actor.id],
  );

  await loginAs(page, actor);
  await page.goto('/ru/dashboard');

  await expect(page).toHaveURL(/\/ru\/dashboard$/);

  const sidebar = page.locator('aside');
  const today = sidebar.getByRole('link', { name: 'Сегодня' });
  const rail = sidebar.locator('div.glass').first();
  await expect(today).toHaveAttribute('aria-current', 'page');
  await expect(rail).toHaveCSS('width', '64px');
  await today.hover();
  await expect(rail).toHaveCSS('width', '256px');
  const todayBox = (await today.boundingBox())!;
  await page.mouse.move(0, todayBox.y + todayBox.height / 2);
  // Wait through the leave delay and collapse transition.
  await page.waitForTimeout(650);
  await expect(rail).toHaveCSS('width', '256px');
  await page.mouse.move(600, 200);
  await expect(rail).toHaveCSS('width', '64px');
  await page.locator('aside').getByRole('button', { name: 'Аккаунт', exact: true }).click();
  await expect(page.getByText(actor.email).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(rail).toHaveCSS('transition-property', 'none');
});

test('clears account A before account B uses the shared browser', async ({ page }) => {
  db = await createDbHarness();
  const a = await db.actor('shared-browser-a');
  const b = await db.actor('shared-browser-b');
  await db.scalar<string>(
    "UPDATE public.profiles SET second_subject = 'physics' WHERE id IN ($1, $2) RETURNING id",
    [a.id, b.id],
  );

  await loginAs(page, a);
  await page.goto('/ru/dashboard');
  await page.locator('aside').getByRole('button', { name: 'Аккаунт', exact: true }).click();
  await expect(page.getByText(a.email).first()).toBeVisible();
  await page.getByRole('button', { name: 'Выйти' }).first().click();
  await expect(page).not.toHaveURL(/\/dashboard$/);

  await loginAs(page, b);
  await page.goto('/ru/dashboard');
  await page.locator('aside').getByRole('button', { name: 'Аккаунт', exact: true }).click();
  await expect(page.getByText(b.email).first()).toBeVisible();
  await expect(page.getByText(a.email)).toHaveCount(0);
});

test('keeps an auth callback redirect on this application origin', async ({ page }) => {
  await page.goto('/auth/callback?next=https%3A%2F%2Fevil.example');

  await expect(page).toHaveURL(/\/ru\/login\?error=auth$/);
});


test('cancelled OAuth preserves the class link and shows a localized error', async ({ page }) => {
  const next = '/kk/join?code=abcdefghijklmnopqrstuvwxyz012345';
  await page.context().addCookies([{ name: 'alemprep_auth_next', value: encodeURIComponent(next), url: 'http://127.0.0.1:3001', httpOnly: true, sameSite: 'Lax' }]);
  await page.goto('/auth/callback?error=access_denied&next=%2Fkk%2Fdashboard');
  const url = new URL(page.url());
  expect(url.pathname).toBe('/kk/login');
  expect(url.searchParams.get('next')).toBe(next);
  await expect(page.getByRole('alert').filter({ hasText: kk.auth.signInError })).toBeVisible();
  expect((await page.context().cookies()).find((cookie) => cookie.name === 'alemprep_auth_next')).toBeUndefined();
});
