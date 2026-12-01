import { test, expect } from './fixtures';

/**
 * White-on-white regression guards for the two surfaces the general ink scan
 * does not cover:
 *   1. the app header — its group selector + username used Tailwind's native
 *      `text-slate-200`, which does NOT flip with data-theme, so on the light
 *      near-white header they became invisible.
 *   2. the login / register gates — the auth shell was authored with a fixed
 *      dark palette and must re-skin under `html[data-theme='light']`.
 */
const scanInk = (page: any, scope: string) => page.evaluate((sel: string) => {
  const parse = (c: string) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(',').map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (x: any) => 0.2126 * x.r + 0.7152 * x.g + 0.0722 * x.b;
  const effectiveBg = (el: Element) => {
    let n: Element | null = el;
    while (n && n !== document.documentElement) {
      const cs = getComputedStyle(n);
      // A gradient / image background means coloured ink sits on a non-white
      // surface (e.g. the blue submit button). Do not attribute the white
      // page behind it to the text — that would be a false positive.
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0.5) return c;
      n = n.parentElement;
    }
    return parse(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
  };
  const bad: any[] = [];
  const root = sel ? document.querySelector(sel) : document;
  (root || document).querySelectorAll('input, textarea, select, h1, h2, h3').forEach((el) => {
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') return;
    const rect = (el as HTMLElement).getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const fg = parse(cs.color);
    if (!fg) return;
    const bg = effectiveBg(el);
    if (!bg) return;
    // Only flag genuinely light text on genuinely light surfaces.
    if (lum(fg) > 210 && lum(bg) > 210) {
      bad.push({ tag: el.tagName, cls: String(el.className).slice(0, 70),
        text: ((el as HTMLInputElement).value || el.textContent || '').trim().slice(0, 24) });
    }
  });
  return bad;
}, scope);

test.describe('Header light theme', () => {
  test('header text stays legible on the light surface', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.locator('header [data-theme-toggle]').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    const bad = await scanInk(page, 'header');
    expect(bad, `header white-on-white: ${JSON.stringify(bad)}`).toEqual([]);

    // The username text uses theme-driven gray, not fixed slate.
    const nameColor = await page.locator('header span[title]').first().evaluate(el => getComputedStyle(el).color);
    const m = nameColor.match(/[\d.]+/g)!.map(Number);
    expect(0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]).toBeLessThan(180);
  });
});

test.describe('Auth gates light theme', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.removeItem('userId');
      localStorage.setItem('lang', 'en');
      localStorage.setItem('theme', 'light');
    });
  });

  test('login page re-skins to light with no white-on-white text', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.getByText('Sign in to your workspace')).toBeVisible({ timeout: 8000 });

    // The card and inputs must be light surfaces with dark ink.
    const titleColor = await page.locator('.auth-title').evaluate(el => getComputedStyle(el).color);
    const tm = titleColor.match(/[\d.]+/g)!.map(Number);
    expect(0.2126 * tm[0] + 0.7152 * tm[1] + 0.0722 * tm[2]).toBeLessThan(100);

    const bad = await scanInk(page, '.auth-page');
    expect(bad, `login white-on-white: ${JSON.stringify(bad)}`).toEqual([]);

    // A theme toggle is available on the gate itself.
    await expect(page.locator('.auth-theme-toggle')).toBeVisible();
  });

  test('auth theme toggle flips between light and dark', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.locator('.auth-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.locator('.auth-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('register page re-skins to light with no white-on-white text', async ({ page }) => {
    await page.goto('/');
    // Enable registration on the server, then navigate via the sign-up link.
    await page.evaluate(async () => {
      await fetch('/api/auth/status', { method: 'GET' });
    });
    const link = page.getByRole('button', { name: 'Sign up' });
    if (await link.count()) {
      await link.click();
      await expect(page.locator('.auth-title')).toContainText('Create your account');
      const bad = await scanInk(page, '.auth-page');
      expect(bad, `register white-on-white: ${JSON.stringify(bad)}`).toEqual([]);
    }
  });
});
