import { test, expect } from './fixtures';

/**
 * White-on-white guard. Several components were authored against the dark
 * surface with hard-coded white ink (plain `text-white`, or the fixed
 * `text-slate-*` light ramp). On the light theme those become invisible.
 * Walk every tab and flag any text control / heading whose ink AND effective
 * background are both near-white.
 */
async function scanInk(page: any) {
  return page.evaluate(() => {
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
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0.5) return c;
        n = n.parentElement;
      }
      return parse(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
    };
    const bad: any[] = [];
    document.querySelectorAll('input, textarea, select, h1, h2, h3').forEach((el) => {
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') return;
      const rect = (el as HTMLElement).getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const fg = parse(cs.color);
      if (!fg) return;
      const bg = effectiveBg(el);
      if (lum(fg) > 210 && lum(bg) > 210) {
        bad.push({
          tag: el.tagName,
          cls: String(el.className).slice(0, 90),
          text: ((el as HTMLInputElement).value || el.textContent || '').trim().slice(0, 30),
          color: cs.color,
        });
      }
    });
    return bad;
  });
}

test('light theme has no white-on-white text on any tab', async ({ page, api }) => {
  test.setTimeout(120000);
  // Seed a draft so the designer actually has a graph (and a property panel).
  const name = 'InkScan ' + Date.now();
  await api.importDraft(name, [
    { id: 'a', type: 'userTask', position: { x: 120, y: 120 }, data: { name: 'Review', assignee: 'alice' } },
  ], []);

  await page.goto('/');
  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  for (const tab of ['Designer', 'Monitor', 'Dashboard', 'Flow Tree', 'Groups']) {
    await page.getByRole('button', { name: tab, exact: true }).click();
    await page.waitForTimeout(350);
    const bad = await scanInk(page);
    expect(bad, `${tab} has white-on-white text: ${JSON.stringify(bad)}`).toEqual([]);
  }
});

test('property panel input ink flips with the theme', async ({ page, api }) => {
  const name = 'InkPanel ' + Date.now();
  await api.importDraft(name, [
    { id: 'a', type: 'userTask', position: { x: 120, y: 120 }, data: { name: 'ReviewNode' } },
  ], []);

  const readInk = () => page.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll('input'));
    const el = inputs.find(i => i.value === 'ReviewNode') || inputs[0];
    const cs = getComputedStyle(el);
    const m = cs.color.match(/[\d.]+/g)!.map(Number);
    return { r: m[0], g: m[1], b: m[2], found: !!inputs.find(i => i.value === 'ReviewNode') };
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Designer', exact: true }).click();
  await page.getByText(name, { exact: false }).first().click();
  await page.locator('.react-flow__node').first().waitFor({ timeout: 10000 });
  await page.locator('.react-flow__node').first().click();
  await page.waitForTimeout(400);

  // Dark: the value must be drawn in bright ink (near-white).
  const dark = await readInk();
  expect(dark.found).toBe(true);
  expect(0.2126 * dark.r + 0.7152 * dark.g + 0.0722 * dark.b).toBeGreaterThan(200);

  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const light = await readInk();
  expect(0.2126 * light.r + 0.7152 * light.g + 0.0722 * light.b).toBeLessThan(100);
});
