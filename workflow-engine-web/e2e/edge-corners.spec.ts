import { test, expect } from './fixtures';

/**
 * "Smart reveal" corners: a line starts with a single grip; hovering a
 * selected elbow shows faint "+" markers on its segments; dragging one pulls
 * out a new corner. Geometry stays orthogonal, is capped at MAX_CORNERS, and
 * each corner can be removed by double-clicking it. Curves never get "+".
 */

function expectOrthogonal(d: string) {
  const tokens = d.match(/[MLQ]|-?\d+(?:\.\d+)?/g) || [];
  let i = 0;
  let last: [number, number] | null = null;
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M' || cmd === 'L') {
      const x = parseFloat(tokens[i++]);
      const y = parseFloat(tokens[i++]);
      if (cmd === 'L' && last) {
        expect(Math.abs(x - last[0]) < 0.5 || Math.abs(y - last[1]) < 0.5,
          `slanted segment in ${d}`).toBe(true);
      }
      last = [x, y];
    } else if (cmd === 'Q') {
      i += 2; // skip control point
      last = [parseFloat(tokens[i++]), parseFloat(tokens[i++])];
    }
  }
}

async function openDraft(page: any, api: any, name: string, shape: string) {
  const draft: any = await api.importDraft(name,
    [
      { id: 'a', type: 'startEvent', position: { x: 120, y: 160 }, data: { name: 'Start' } },
      { id: 'b', type: 'userTask', position: { x: 560, y: 300 }, data: { name: 'Review', assignee: 'u' } },
    ],
    [
      { id: 'e1', source: 'a', target: 'b', data: { edgeType: 'direct', edgeShape: shape } },
    ]);
  let targetPage = 1;
  for (let p = 1; p <= 30; p++) {
    const r: any = await api.listDrafts(p, 10);
    if ((r.items || r).some((d: any) => d.id === draft.id)) { targetPage = p; break; }
  }
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Designer' })).toBeVisible({ timeout: 8000 });
  await page.getByRole('button', { name: 'Designer' }).click();
  for (let p = 1; p < targetPage; p++) await page.getByRole('button', { name: /Load more/ }).click();
  await page.getByText(name, { exact: false }).first().click();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1, { timeout: 10000 });
  return draft;
}

async function hoverEdge(page: any) {
  const grip = page.locator('[data-edge-grip]').first();
  const b = await grip.boundingBox();
  await page.mouse.move(b!.x + b!.width / 2, b!.y + b!.height / 2);
}

async function dragPlus(page: any) {
  await hoverEdge(page);
  const markers = page.locator('[data-edge-insert]');
  await expect(markers.first()).toBeVisible({ timeout: 5000 });
  const b = await markers.first().boundingBox();
  await page.mouse.move(b!.x + b!.width / 2, b!.y + b!.height / 2);
  await page.mouse.down();
  await page.mouse.move(b!.x + b!.width / 2 - 35, b!.y + b!.height / 2 + 60, { steps: 10 });
  await page.mouse.up();
}

test.describe('Smart-reveal edge corners', () => {
  test('hover reveals +, drag inserts orthogonal corners, capped at 4, double-click removes', async ({ page, api }) => {
    const name = `Corners ${Date.now()}`;
    const draft = await openDraft(page, api, name, 'step');

    const path = page.locator('.react-flow__edge-path').first();
    await path.click({ force: true });
    // Selected: one virtual grip is shown.
    await expect(page.locator('[data-edge-grip]')).toHaveCount(1, { timeout: 5000 });

    // Hover the grip on the line → "+" markers appear on its segments.
    await hoverEdge(page);
    await expect(page.locator('[data-edge-insert]').first()).toBeVisible({ timeout: 5000 });

    // Drag the first "+" out. The virtual grip is replaced by ONE real
    // corner, so the grip count stays at 1 — but the path must change.
    const dBeforeInsert = await path.getAttribute('d');
    await dragPlus(page);
    await expect(page.locator('[data-edge-grip]')).toHaveCount(1);
    expect(await path.getAttribute('d')).not.toBe(dBeforeInsert);
    expectOrthogonal((await path.getAttribute('d'))!);

    // Each further drag adds one corner: 2, 3, then 4 (the cap).
    await dragPlus(page);
    await expect(page.locator('[data-edge-grip]')).toHaveCount(2);
    await dragPlus(page);
    await expect(page.locator('[data-edge-grip]')).toHaveCount(3);
    await dragPlus(page);
    await expect(page.locator('[data-edge-grip]')).toHaveCount(4);
    expectOrthogonal((await path.getAttribute('d'))!);

    // At the cap the insert markers are gone even while hovering.
    await hoverEdge(page);
    await expect(page.locator('[data-edge-insert]')).toHaveCount(0);

    // Double-click one corner → removes it, back to 3, still orthogonal.
    await page.locator('[data-edge-grip]').first().dblclick({ force: true });
    await expect(page.locator('[data-edge-grip]')).toHaveCount(3);
    expectOrthogonal((await path.getAttribute('d'))!);

    // Persisted as points[] (three entries), not the legacy single point.
    await page.waitForTimeout(11500);
    const saved: any = await api.getDraft(draft.id);
    const e: any = saved.edges.find((x: any) => x.id === 'e1');
    expect(e.data.edgeShape).toBe('step');
    expect(e.data.bend.points).toHaveLength(3);
    expect(e.data.bend.points.every((p: any) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });

  test('curve never shows insert markers even when hovered', async ({ page, api }) => {
    await openDraft(page, api, `CurveNoPlus ${Date.now()}`, 'default');
    const path = page.locator('.react-flow__edge-path').first();
    await path.click({ force: true });
    await hoverEdge(page);
    await expect(page.locator('[data-edge-grip]')).toHaveCount(1);
    await expect(page.locator('[data-edge-insert]')).toHaveCount(0);
  });
});
