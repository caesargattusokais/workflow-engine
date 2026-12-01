import { test, expect } from './fixtures';

/**
 * Elastic edges: a selected edge exposes virtual grips sampled from the
 * actual path; dragging one stretches the spline, double-click removes a
 * real control point. All geometry round-trips through the draft.
 */
test.describe('Elastic edge grips', () => {
  test('drag a grip to reshape and double-click to remove it', async ({ page, api }) => {
    const name = `Grip Edge ${Date.now()}`;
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

    // Selecting the edge reveals two virtual grips sampled from the curve.
    const path = page.locator('.react-flow__edge-path').first();
    await path.click({ force: true });
    await expect(page.locator('[data-edge-waypoint]')).toHaveCount(2, { timeout: 5000 });

    // Drag the first grip — virtual points are materialised into waypoints.
    const grip = page.locator('[data-edge-waypoint="0"]').first();
    const before = await grip.boundingBox();
    expect(before).not.toBeNull();
    await page.mouse.move(before!.x + before!.width / 2, before!.y + before!.height / 2);
    await page.mouse.down();
    await page.mouse.move(before!.x - 40, before!.y + 100, { steps: 10 });
    await page.mouse.up();
    await expect(page.locator('[data-edge-waypoint]')).toHaveCount(2);
    const after = await grip.boundingBox();
    expect(Math.abs(after!.y - before!.y)).toBeGreaterThan(20);

    // Double-click the second grip to remove it.
    await page.locator('[data-edge-waypoint="1"]').first().dblclick();
    await expect(page.locator('[data-edge-waypoint]')).toHaveCount(1);

    // Autosave debounce is 10s.
    await page.waitForTimeout(11500);
    const saved: any = await api.getDraft(draft.id);
    const routed = saved.edges.filter((e: any) => e.data?.waypoints?.length > 0);
    expect(routed.length).toBe(1);
    expect(routed[0].data.waypoints).toHaveLength(1);
    expect(Number.isFinite(routed[0].data.waypoints[0].x)).toBe(true);
  });
});
