import { test, expect } from './fixtures';

/**
 * Full GitHub OAuth flow against the local mock provider (docker/mock-oauth.js).
 * Run with E2E_MOCK_OAUTH=1 so Playwright wires the provider endpoints and starts
 * the mock service. Verifies: button → authorize → consent → callback with code
 * and state → local account created → session cookie set → app shell visible.
 */
test.describe('OAuth login via local mock provider', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.removeItem('userId');
      localStorage.setItem('lang', 'en');
    });
  });

  test('authorize → consent → callback signs in as a new OAuth account', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('Sign in to your workspace')).toBeVisible({ timeout: 8000 });

    // Provider discovery should now list GitHub.
    await expect(page.getByRole('button', { name: 'GitHub' })).toBeVisible({ timeout: 8000 });

    await page.getByRole('button', { name: 'GitHub' }).click();

    // Land on the mock provider's consent screen.
    await expect(page.getByText('Local mock provider')).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('heading', { name: /Authorize FlowForge/ })).toBeVisible();
    // First account (mock-alice) is pre-selected; clicking Authorize submits the form.
    await page.getByRole('button', { name: 'Authorize' }).click();

    // Back in the app: session established, app shell visible, new gh_<id> user shown.
    await expect(page.getByRole('button', { name: 'Designer' })).toBeVisible({ timeout: 12000 });
    await expect(page.getByText('Mock Alice')).toBeVisible({ timeout: 8000 });

    // Session cookie must have been set by the callback.
    const cookies = await page.context().cookies();
    expect(cookies.some(c => c.name === 'wf_session' && c.value.length > 20)).toBeTruthy();
  });

  test('denying authorization returns to login with an error, no session', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'GitHub' })).toBeVisible({ timeout: 8000 });
    await page.getByRole('button', { name: 'GitHub' }).click();
    await expect(page.getByText('Local mock provider')).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: 'Deny' }).click();

    // Mock redirects back with ?error=access_denied; our callback ignores it and
    // redirects home without a session → login gate reappears.
    await expect(page.getByText('Sign in to your workspace')).toBeVisible({ timeout: 10000 });
    const cookies = await page.context().cookies();
    expect(cookies.some(c => c.name === 'wf_session' && c.value.length > 20)).toBeFalsy();
  });
});
