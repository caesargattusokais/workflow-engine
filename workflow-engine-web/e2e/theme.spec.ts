import { test, expect } from './fixtures';

/**
 * Theme switching: a single data-theme switch on <html> flips the whole
 * CSS-variable neutral ramp. Dark is the default; light must persist across
 * reloads and actually change computed surfaces (not just the icon).
 */
test('defaults to dark, toggles to light with real colour change', async ({ page }) => {
  await page.goto('/');

  // Default dark.
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(darkBg).toBe('rgb(20, 23, 30)'); // --g-900 dark

  // Toggle via the header button.
  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(lightBg).not.toBe(darkBg);
  expect(lightBg).toBe('rgb(252, 253, 254)'); // --g-900 light

  // Persisted in localStorage.
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('light');
});

test('light theme survives reload with no flash-back to dark', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await page.reload();
  // The boot script sets data-theme before first paint; after reload it must
  // still be light.
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe('rgb(252, 253, 254)');

  // Toggle back to dark.
  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('dark');
});

test('canvas surface follows the theme', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Designer', exact: true }).click();
  const canvas = page.locator('[data-flow-canvas]').first();
  const darkBg = await canvas.evaluate(el => getComputedStyle(el).backgroundImage);
  expect(darkBg).toContain('27, 33, 48'); // #1b2130 dark canvas

  await page.locator('[data-theme-toggle]').click();
  const lightBg = await canvas.evaluate(el => getComputedStyle(el).backgroundImage);
  expect(lightBg).not.toBe(darkBg);
  expect(lightBg).toContain('255, 255, 255'); // white light canvas
});
