import { test, expect } from './fixtures';

/**
 * Language switch on the login/register gate. The gate lives inside I18nProvider
 * but had no switcher; AuthShell now exposes 中/EN next to the theme toggle.
 * These tests start from a clean session so the gate is shown.
 */
test.describe('Auth page language switch', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      // Only reset once per browser context: addInitScript re-runs on every
      // navigation/reload, which would otherwise wipe the persisted language
      // right before the persistence assertion.
      if (!sessionStorage.getItem('__auth_lang_init')) {
        localStorage.removeItem('userId');
        localStorage.removeItem('lang');
        localStorage.removeItem('theme');
        sessionStorage.setItem('__auth_lang_init', '1');
      }
    });
  });

  test('中/EN toggles login page copy both ways', async ({ page }) => {
    await page.goto('/');
    const zhTitle = page.getByText('登录工作区');
    const enTitle = page.getByText('Sign in to your workspace');
    // Force English as the starting language via the switcher.
    await expect(zhTitle.or(enTitle)).toBeVisible({ timeout: 8000 });
    const zhBtn = page.locator('.auth-lang-toggle button', { hasText: '中' });
    const enBtn = page.locator('.auth-lang-toggle button', { hasText: 'EN' });
    await expect(zhBtn).toBeVisible();
    await expect(enBtn).toBeVisible();

    await zhBtn.click();
    await expect(zhTitle).toBeVisible({ timeout: 5000 });
    await expect(zhBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(enBtn).toHaveAttribute('aria-pressed', 'false');
    // Username label follows the language.
    await expect(page.getByText('用户名', { exact: true })).toBeVisible();

    await enBtn.click();
    await expect(enTitle).toBeVisible({ timeout: 5000 });
    await expect(enBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Username', { exact: true })).toBeVisible();
  });

  test('language choice persists across reload', async ({ page }) => {
    await page.goto('/');
    await page.locator('.auth-lang-toggle button', { hasText: '中' }).click();
    await expect(page.getByText('登录工作区')).toBeVisible({ timeout: 5000 });
    await page.reload();
    await expect(page.getByText('登录工作区')).toBeVisible({ timeout: 8000 });
    await expect(page.locator('.auth-lang-toggle button', { hasText: '中' }))
      .toHaveAttribute('aria-pressed', 'true');
  });

  test('switcher is readable in both themes (no white-on-white)', async ({ page }) => {
    const lum = (rgb: string) => {
      const m = rgb.match(/(\d+),\s*(\d+),\s*(\d+)/);
      if (!m) return -1;
      return 0.2126 * +m[1] + 0.7152 * +m[2] + 0.0722 * +m[3];
    };
    await page.goto('/');
    for (const theme of ['dark', 'light']) {
      await page.evaluate(t => {
        localStorage.setItem('theme', t);
        document.documentElement.setAttribute('data-theme', t);
      }, theme);
      await expect(page.locator('.auth-lang-toggle button', { hasText: '中' })).toBeVisible();
      const active = await page.evaluate(() => {
        const btn = document.querySelector('.auth-lang-toggle button.active') as HTMLButtonElement;
        const cs = getComputedStyle(btn);
        return { fg: cs.color, bg: cs.backgroundColor };
      });
      // Active pill must have contrasting fg/bg regardless of theme.
      expect(Math.abs(lum(active.fg) - lum(active.bg))).toBeGreaterThan(60);
    }
  });

  test('language carries into the app after login', async ({ page }) => {
    await page.goto('/');
    await page.locator('.auth-lang-toggle button', { hasText: '中' }).click();
    await expect(page.getByText('登录工作区')).toBeVisible({ timeout: 5000 });
    await page.locator('input[autocomplete="username"]').fill('admin');
    await page.locator('input[autocomplete="current-password"]').fill('admin123');
    await page.getByRole('button', { name: /登[录陆]/ }).click();
    // Main app tabs should now be Chinese, not English.
    await expect(page.getByText('设计器', { exact: true })).toBeVisible({ timeout: 8000 });
    await expect(page.getByText('流程树', { exact: true })).toBeVisible();
  });
});
