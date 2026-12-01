import { test, expect } from './fixtures';

/**
 * Curve edges: the grip can be dragged in ANY direction; the line stays a
 * smooth S-shaped cubic Bézier and simply bulges toward the point (it must
 * NOT collapse into a single-arc bow). Switching shape afterwards takes
 * effect, discarding the old geometry.
 */
test.describe('Curve edge dragging', () => {
  test('drag the bow any direction; switching shape resets it and really switches', async ({ page, api }) => {
    const name = `Curve Drag ${Date.now()}`;
    const draft = await api.importDraft(name,
      [
        { id: 'a', type: 'startEvent', position: { x: 120, y: 160 }, data: { name: 'Start' } },
        { id: 'b', type: 'userTask', position: { x: 520, y: 260 }, data: { name: 'Review', assignee: 'u' } },
      ],
      [
        { id: 'e1', source: 'a', target: 'b', data: { edgeType: 'direct', edgeShape: 'default' } },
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

    // Selecting shows exactly one grip, sampled off the curve.
    await path.click({ force: true });
    const grip = page.locator('[data-edge-grip]').first();
    await expect(grip).toBeVisible({ timeout: 5000 });
    const box = await grip.boundingBox();
    expect(box).not.toBeNull();

    // Diagonal drag: both axes at once, the case the old curvature mapping
    // could not express (it only deepened the S-bend along the connection).
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width / 2 - 90, box!.y + box!.height / 2 + 130, { steps: 12 });
    await page.mouse.up();

    const dDragged = await path.getAttribute('d');
    expect(dDragged).not.toBe(dBefore);
    // Must remain a cubic S-curve (two control points), not a single-arc bow.
    expect(dDragged).toContain('C');
    expect((dDragged!.match(/C/g) || []).length).toBe(1);
    expect(dDragged).not.toContain(' Q');

    await page.waitForTimeout(11500); // autosave debounce is 10s
    let saved: any = await api.getDraft(draft.id);
    let e: any = saved.edges.find((x: any) => x.id === 'e1');
    expect(e.data.edgeShape).toBe('default');
    // Curve keeps exactly one bulge point — no corners can be added to it.
    expect(e.data.bend.points).toHaveLength(1);
    expect(Number.isFinite(e.data.bend.points[0].x) && Number.isFinite(e.data.bend.points[0].y)).toBe(true);

    // Switch to elbow via the shape toolbar. This used to be a no-op because
    // waypoints outranked edgeShape; now the shape change wins immediately.
    await page.locator('svg[aria-label="step"]').first().click();
    await expect.poll(async () =>
      (await page.locator('.react-flow__edge').first().getAttribute('class')) || ''
    ).toContain('react-flow__edge-step');

    await page.waitForTimeout(11500);
    saved = await api.getDraft(draft.id);
    e = saved.edges.find((x: any) => x.id === 'e1');
    expect(e.data.edgeShape).toBe('step');
    expect(e.data.bend).toBeUndefined();
  });
});
