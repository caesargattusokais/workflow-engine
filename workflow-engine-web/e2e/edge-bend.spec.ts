import { test, expect } from './fixtures';

/**
 * ProcessOn-style elastic edges: pressing the line body inserts a control
 * point under the cursor; dragging stretches the spline; the geometry is
 * persisted in the draft's graph JSON.
 */
test.describe('Elastic edge dragging', () => {
  test('drag the line body to add a waypoint and persist it', async ({ page, api }) => {
    const name = `Elastic Edge ${Date.now()}`;
    const draft = await api.importDraft(name,
      [
        { id: 'a', type: 'startEvent', position: { x: 120, y: 160 }, data: { name: 'Start' } },
        { id: 'b', type: 'userTask', position: { x: 520, y: 260 }, data: { name: 'Review', assignee: 'u' } },
      ],
      [
        { id: 'e1', source: 'a', target: 'b', data: { edgeType: 'direct' } },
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

    const visiblePath = page.locator('.react-flow__edge-path').first();
    const dBefore = await visiblePath.getAttribute('d');
    expect(dBefore).toBeTruthy();

    // Grab the line body at its midpoint and pull it down-right — no "+"
    // button, no shape switch: the line itself is the drag handle.
    const box = await visiblePath.boundingBox();
    expect(box).not.toBeNull();
    const sx = box!.x + box!.width / 2, sy = box!.y + box!.height / 2;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 60, sy + 90, { steps: 12 });
    await page.mouse.up();

    // A control point was created and the spline actually changed.
    const dAfter = await visiblePath.getAttribute('d');
    expect(dAfter).not.toBe(dBefore);
    expect(dAfter).toContain(' C '); // Catmull-Rom → cubic Bézier
    await expect(page.locator('[data-edge-waypoint]').first()).toBeVisible({ timeout: 5000 });

    // Autosave debounce is 10s.
    await page.waitForTimeout(11500);
    const saved: any = await api.getDraft(draft.id);
    const routed = saved.edges.filter((e: any) => e.data?.waypoints?.length > 0);
    expect(routed.length).toBe(1);
    expect(routed[0].data.waypoints).toHaveLength(1);
    const wp = routed[0].data.waypoints[0];
    expect(Number.isFinite(wp.x) && Number.isFinite(wp.y)).toBe(true);
  });
});
