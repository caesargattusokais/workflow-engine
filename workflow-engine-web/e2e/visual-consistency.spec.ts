import { test, expect, workflows } from './fixtures';

/**
 * The flow tree, designer and monitor flows must speak the same visual
 * language: 3px type strip, uppercase category tag, emerald connection dots,
 * 2.6px+ semantic edges. This guard also catches the white-on-white regression
 * where NodeShell used `text-gray-50` on a white light-theme card.
 */
const lum = (c: string) => {
  const m = c.match(/[\d.]+/g);
  if (!m || m.length < 3) return 999;
  return 0.2126 * +m[0] + 0.7152 * +m[1] + 0.0722 * +m[2];
};

async function readCanvas(page: any) {
  return page.evaluate(() => {
    const card = document.querySelector('.react-flow__node .node-card') as HTMLElement | null;
    if (!card) return null;
    const strip = card.firstElementChild as HTMLElement | null;
    const divs = Array.from(card.querySelectorAll('div, span'));
    const nameEl = divs.find(d => getComputedStyle(d).fontSize === '13px');
    const tagEl = divs.find(d => getComputedStyle(d).fontSize === '9px'
      && /^[A-Z][A-Z ]*$/.test((d.textContent || '').trim()));
    const handle = document.querySelector('.react-flow__node .react-flow__handle') as HTMLElement | null;
    const edge = document.querySelector('.react-flow__edge path.react-flow__edge-path') as SVGPathElement | null;
    return {
      stripH: strip ? Math.round(strip.getBoundingClientRect().height) : 0,
      nameColor: nameEl ? getComputedStyle(nameEl).color : '',
      tag: tagEl ? (tagEl.textContent || '').trim() : '',
      handleBg: handle ? getComputedStyle(handle).backgroundColor : '',
      edgeWidth: edge ? parseFloat(getComputedStyle(edge).strokeWidth) : 0,
      edgeStroke: edge ? getComputedStyle(edge).stroke : '',
    };
  });
}

test('designer cards and edges share the flow-tree visual language', async ({ page, api }) => {
  const name = 'VisualSync ' + Date.now();
  await api.importDraft(name, [
    { id: 'a', type: 'userTask', position: { x: 120, y: 120 }, data: { name: 'Review' } },
    { id: 'b', type: 'serviceTask', position: { x: 120, y: 320 }, data: { name: 'Notify' } },
  ], [{ id: 'e1', source: 'a', target: 'b', data: { edgeType: 'direct' } }]);

  await page.goto('/');
  await page.getByRole('button', { name: 'Designer', exact: true }).click();
  await page.getByText(name, { exact: false }).first().click();
  await page.locator('.react-flow__node').first().waitFor({ timeout: 10000 });
  await page.waitForTimeout(350);

  const dark = await readCanvas(page);
  expect(dark).not.toBeNull();
  expect(dark!.stripH).toBeGreaterThanOrEqual(3);
  expect(dark!.tag).toMatch(/^[A-Z][A-Z ]+$/);
  expect(dark!.edgeWidth).toBeGreaterThanOrEqual(2.5);
  expect(dark!.handleBg).toBe('rgb(47, 245, 155)');

  // Light theme: card is white, so the name must stay dark ink.
  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.waitForTimeout(250);
  const light = await readCanvas(page);
  expect(lum(light!.nameColor)).toBeLessThan(100);
  expect(light!.handleBg).toBe('rgb(5, 150, 105)');
});

test('monitor flow reuses the designer edge language and card accents', async ({ page, api }) => {
  const def = await api.deploy(workflows.simpleLinear);
  await api.startInstance(def.id);

  await page.goto('/');
  await page.getByRole('button', { name: 'Monitor', exact: true }).click();
  await page.waitForTimeout(1200);
  const instance = page.locator('.p-1\\.5.rounded.cursor-pointer').first();
  await expect(instance).toBeVisible({ timeout: 10000 });
  await instance.click();
  await page.locator('.react-flow__node').first().waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);

  const v = await readCanvas(page);
  expect(v).not.toBeNull();
  expect(v!.stripH).toBeGreaterThanOrEqual(3);
  expect(v!.tag).toMatch(/^[A-Z][A-Z ]+$/);
  expect(v!.edgeWidth).toBeGreaterThanOrEqual(2.5);
  expect(v!.handleBg).toBe('rgb(47, 245, 155)');

  // Light theme: the AI copilot button must not be pale ink on a pale surface.
  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.waitForTimeout(250);
  const ai = await page.locator('.wf-ai-btn').evaluate(el => {
    const cs = getComputedStyle(el);
    return { color: cs.color, bg: cs.backgroundColor };
  });
  expect(lum(ai.color)).toBeLessThan(100);
});
