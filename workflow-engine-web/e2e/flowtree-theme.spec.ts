import { test, expect } from './fixtures';

/**
 * Flow Tree now follows the global theme: a dark palette in the default dark
 * theme, and the original pale palette in light mode. This guard reads the
 * ACTUAL computed colours of the card / ink / edge so a future hard-coded
 * light value can't silently creep back in.
 */
async function seedDraft(api: any) {
  const nodes = [
    { id: 'a', type: 'startEvent', position: { x: 120, y: 40 }, data: { name: 'Start' } },
    { id: 'b', type: 'userTask', position: { x: 120, y: 180 }, data: { name: 'Review', assignee: 'alice' } },
  ];
  const edges = [{ id: 'e1', source: 'a', target: 'b', data: { edgeType: 'direct', edgeShape: 'smoothstep' } }];
  await api.importDraft('FlowTree Theme ' + Date.now(), nodes, edges);
}

function lum(rgb: string) {
  const m = rgb.match(/[\d.]+/g)!.map(Number);
  return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
}

async function readPalette(page: any) {
  await page.getByRole('button', { name: 'Flow Tree' }).click();
  await expect(page.locator('.react-flow__node').first()).toBeVisible();
  const card = page.locator('.react-flow__node').first().locator('div.rounded-xl').first();
  const cardBg = await card.evaluate((el: any) => getComputedStyle(el).backgroundColor);
  const nameInk = await page.getByText('Review', { exact: true }).evaluate((el: any) => getComputedStyle(el).color);
  const edgeStroke = await page.locator('.react-flow__edge path.react-flow__edge-path').first()
    .evaluate((el: any) => getComputedStyle(el).stroke);
  const pageBg = await page.evaluate(() => getComputedStyle(document.querySelector('.ft-page-bg, [class*="flex h-full w-full"]') || document.body).backgroundColor);
  return { cardBg, nameInk, edgeStroke, pageBg };
}

test.beforeEach(async ({ api }) => { await seedDraft(api); });

test('flow tree uses a dark palette in the default dark theme', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const p = await readPalette(page);
  // Dark card surface, bright ink, and a mid-tone blue edge.
  expect(lum(p.cardBg)).toBeLessThan(90);
  expect(lum(p.nameInk)).toBeGreaterThan(180);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ft-card'))).toContain('#232a38');
});

test('flow tree restores the pale palette in light theme', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const p = await readPalette(page);
  // White card, dark ink — the original look preserved exactly.
  expect(lum(p.cardBg)).toBeGreaterThan(240);
  expect(lum(p.nameInk)).toBeLessThan(100);
  expect(p.edgeStroke).toBe('rgb(147, 180, 214)'); // #93b4d6
});

test('switching theme repaints the same flow tree live', async ({ page }) => {
  await page.goto('/');
  const dark = await readPalette(page);
  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.waitForTimeout(150);
  const light = await readPalette(page);
  expect(lum(light.cardBg)).toBeGreaterThan(lum(dark.cardBg) + 100);
  expect(lum(light.nameInk)).toBeLessThan(lum(dark.nameInk) - 100);
});
