import { test, expect } from './fixtures';

/**
 * Assert every straight (L) segment of an orthogonal path is axis-aligned.
 * This locks in the shape's defining trait: dragging moves the corner freely
 * but never turns a step/rounded edge into slanted lines.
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

/**
 * Rounded/elbow edges keep an orthogonal Z-step whose inner corner follows
 * the dragged point in ANY direction. Straight edges have no geometry and
 * therefore no grip at all.
 */
test.describe('Free-direction edge dragging', () => {
  test('elbow corner follows a diagonal drag; straight edges expose no grip', async ({ page, api }) => {
    const name = `Elbow Drag ${Date.now()}`;
    const draft = await api.importDraft(name,
      [
        { id: 'a', type: 'startEvent', position: { x: 120, y: 160 }, data: { name: 'Start' } },
        { id: 'b', type: 'userTask', position: { x: 520, y: 260 }, data: { name: 'Review', assignee: 'u' } },
      ],
      [
        { id: 'e1', source: 'a', target: 'b', data: { edgeType: 'direct', edgeShape: 'smoothstep' } },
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

    const path = page.locator('.react-flow__edge-path').first();
    const dBefore = await path.getAttribute('d');
    await path.click({ force: true });
    const grip = page.locator('[data-edge-grip]').first();
    await expect(grip).toBeVisible({ timeout: 5000 });
    const box = await grip.boundingBox();

    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width / 2 - 140, box!.y + box!.height / 2 - 90, { steps: 12 });
    await page.mouse.up();

    const dAfter = await path.getAttribute('d');
    expect(dAfter).not.toBe(dBefore);
    expect(dAfter).toContain('L'); // orthogonal polyline through the dragged corner
    expectOrthogonal(dAfter!);   // every segment still horizontal or vertical
    expect(dAfter).toContain('Q'); // smoothstep keeps its rounded corners
    await page.waitForTimeout(11500);
    let saved: any = await api.getDraft(draft.id);
    let e: any = saved.edges.find((x: any) => x.id === 'e1');
    // Body-drag on an elbow pulls out the first corner (stored as points[]).
    expect(e.data.bend.points).toHaveLength(1);
    expect(Number.isFinite(e.data.bend.points[0].x) && Number.isFinite(e.data.bend.points[0].y)).toBe(true);

    // Switch to straight globally: no grip should be rendered even when the
    // edge stays selected, and the path becomes a plain line.
    await page.locator('svg[aria-label="straight"]').first().click();
    await expect.poll(async () =>
      (await page.locator('.react-flow__edge').first().getAttribute('class')) || ''
    ).toContain('react-flow__edge-straight');
    await expect(page.locator('[data-edge-grip]')).toHaveCount(0, { timeout: 5000 });
    const dStraight = await page.locator('.react-flow__edge-path').first().getAttribute('d');
    expect(dStraight).not.toContain(' C ');

    await page.waitForTimeout(11500);
    saved = await api.getDraft(draft.id);
    e = saved.edges.find((x: any) => x.id === 'e1');
    expect(e.data.edgeShape).toBe('straight');
    expect(e.data.bend).toBeUndefined();
  });
});
