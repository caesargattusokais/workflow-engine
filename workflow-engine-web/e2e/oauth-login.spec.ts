import { test, expect } from './fixtures';

/** OAuth login entry points. Providers are discovered from the server at runtime,
 *  so the default (no credentials configured) deployment shows no buttons. */
test.describe('OAuth login entry', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.removeItem('userId');
      localStorage.setItem('lang', 'en');
    });
  });

  test('no OAuth buttons when no provider is configured', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('Sign in to your workspace')).toBeVisible({ timeout: 8000 });
    await expect(page.locator('.auth-oauth-btn')).toHaveCount(0);
  });

  test('shows configured providers and links to the authorize endpoint', async ({ page }) => {
    await page.route('**/api/auth/oauth/providers', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ providers: ['github', 'google'] })
    }));
    await page.goto('/');
    await expect(page.getByText('Or continue with')).toBeVisible({ timeout: 8000 });
    await expect(page.getByRole('button', { name: 'GitHub' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Google' })).toBeVisible();

    await page.route('**/api/auth/oauth/github', route => route.fulfill({
      status: 200, contentType: 'text/html', body: 'oauth-authorize-stub'
    }));
    await page.getByRole('button', { name: 'GitHub' }).click();
    await expect(page.getByText('oauth-authorize-stub')).toBeVisible();
  });

  test('callback error reason is shown and query params are cleaned', async ({ page }) => {
    await page.goto('/?oauth=error&reason=exchange_failed');
    await expect(page.getByText(/Authorization failed/)).toBeVisible({ timeout: 8000 });
    await expect(page).toHaveURL(/\/$/);
  });
});
