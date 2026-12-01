import { test, expect } from './fixtures';

/**
 * Regression: dragging a corner backwards used to reshuffle the whole route.
 *
 * Two distinct bugs were fixed:
 *  1. Corners were sorted by axis before routing, so when one corner crossed
 *     another their order flipped and the line jumped/reversed into a zig-zag.
 *     Corners are now visited in insertion order — moving one only reshapes
 *     its two adjacent segments.
 *  2. A plain click (to select the edge) committed an insert/set corner
 *     immediately. Now the corner is only created after >3px of real movement.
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
      i += 2;
      last = [parseFloat(tokens[i++]), parseFloat(tokens[i++])];
    }
  }
}

/** Detect a horizontal step that advances then doubles back: A→B→C where the
 * x direction reverses between two consecutive horizontal legs. */
function hasHorizontalBacktrack(d: string): boolean {
  const xs: number[] = [];
  const tokens = d.match(/[MLQ]|-?\d+(?:\.\d+)?/g) || [];
  let i = 0;
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M' || cmd === 'L') xs.push(parseFloat(tokens[i++]));
    else if (cmd === 'Q') i += 4;
  }
  // Look at the sequence of distinct x-values; a reversal is a + then - (or
  // vice versa) that isn't just the final stub into the target handle.
  let prevDir = 0;
  for (let k = 1; k < xs.length; k++) {
    const delta = xs[k] - xs[k - 1];
    if (Math.abs(delta) < 0.5) continue;
    const dir = Math.sign(delta);
    if (prevDir !== 0 && dir !== prevDir) return true;
    prevDir = dir;
  }
  return false;
}

async function openDraft(page: any, api: any, name: string) {
  const draft: any = await api.importDraft(name,
    [
      { id: 'a', type: 'startEvent', position: { x: 160, y: 160 }, data: { name: 'SRC' } },
      { id: 'b', type: 'userTask', position: { x: 620, y: 320 }, data: { name: 'TGT', assignee: 'u' } },
    ],
    [
      { id: 'e1', source: 'a', target: 'b',
        data: { edgeType: 'direct', edgeShape: 'step',
          bend: { points: [{ x: 500, y: 200 }, { x: 300, y: 260 }] } } },
    ]);
  let targetPage = 1;
  for (let p = 1; p <= 30; p++) {
    const r: any = await api.listDrafts(p, 10);
    if ((r.items || r).some((d: any) => d.id === draft.id)) { targetPage = p; break; }
  }
  await page.goto('/');
  await page.getByRole('button', { name: 'Designer' }).click();
  for (let p = 1; p < targetPage; p++) await page.getByRole('button', { name: /Load more/ }).click();
  await page.getByText(name, { exact: false }).first().click();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1, { timeout: 10000 });
  return draft;
}

test.describe('Backward corner drag', () => {
  test('clicking to select adds no corner; dragging one corner past another does not reshuffle or backtrack', async ({ page, api }) => {
    const draft = await openDraft(page, api, `Reverse ${Date.now()}`);
    const path = page.locator('.react-flow__edge-path').first();
    await page.waitForTimeout(300);

    // Two corners were imported. Selecting the edge must not add a third.
    await path.click({ force: true });
    await expect(page.locator('[data-edge-grip]')).toHaveCount(2, { timeout: 5000 });

    // Drag the SECOND corner (initially at x=300) rightwards PAST the first
    // (x=500). Before the fix this flipped sort order and produced a zig-zag.
    const before = await path.getAttribute('d');
    const b = await page.locator('[data-edge-grip]').nth(1).boundingBox();
    await page.mouse.move(b!.x + b!.width / 2, b!.y + b!.height / 2);
    await page.mouse.down();
    await page.mouse.move(b!.x + b!.width / 2 + 320, b!.y + b!.height / 2 - 40, { steps: 16 });
    await page.mouse.up();

    const after = await path.getAttribute('d');
    expect(after).not.toBe(before);
    expectOrthogonal(after!);
    expect(hasHorizontalBacktrack(after!)).toBe(false);

    // Corner count is unchanged: still exactly two, no stray insert.
    await expect(page.locator('[data-edge-grip]')).toHaveCount(2);

    await page.waitForTimeout(11500);
    const saved: any = await api.getDraft(draft.id);
    const e: any = saved.edges.find((x: any) => x.id === 'e1');
    expect(e.data.bend.points).toHaveLength(2);
  });
});
