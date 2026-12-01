import { test, expect } from './fixtures';

/**
 * ProcessOn-style free routing: a selected edge exposes a "+" on every
 * segment to insert a bend, a grip on every bend to drag it, and double-click
 * removes a bend. Geometry is persisted in the draft's graph JSON.
 */
test.describe('Free edge routing', () => {
  test('add / drag / remove waypoints and persist them in the draft', async ({ page, api }) => {
    const name = `Free Edge ${Date.now()}`;
    const draft = await api.importDraft(name,
      [
        { id: 'a', type: 'startEvent', position: { x: 120, y: 160 }, data: { name: 'Start' } },
        { id: 'b', type: 'userTask', position: { x: 420, y: 260 }, data: { name: 'Review', assignee: 'u' } },
      ],
      [
        { id: 'e1', source: 'a', target: 'b', data: { edgeType: 'direct', edgeShape: 'free' } },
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

    // Selected edge → a "+" appears in the middle of the single segment.
    await page.locator('.react-flow__edge-path').first().click({ force: true });
    const addFirst = page.locator('[data-edge-add="0"]').first();
    await expect(addFirst).toBeVisible({ timeout: 5000 });
    await addFirst.click();
    await expect(page.locator('[data-edge-waypoint]')).toHaveCount(1);

    // Drag the bend to a visibly different position.
    const grip = page.locator('[data-edge-waypoint="0"]').first();
    const before = await grip.boundingBox();
    expect(before).not.toBeNull();
    await page.mouse.move(before!.x + before!.width / 2, before!.y + before!.height / 2);
    await page.mouse.down();
    await page.mouse.move(before!.x + 90, before!.y + 70, { steps: 10 });
    await page.mouse.up();
    const after = await grip.boundingBox();
    expect(Math.abs(after!.x - before!.x) + Math.abs(after!.y - before!.y)).toBeGreaterThan(20);

    // Insert a second bend, then remove one by double-clicking it.
    await page.locator('[data-edge-add="1"]').first().click();
    await expect(page.locator('[data-edge-waypoint]')).toHaveCount(2);
    await page.locator('[data-edge-waypoint="1"]').first().dblclick();
    await expect(page.locator('[data-edge-waypoint]')).toHaveCount(1);

    // Autosave debounce is 10s; verify the remaining bend survives a reload.
    await page.waitForTimeout(11500);
    const saved: any = await api.getDraft(draft.id);
    const routed = saved.edges.filter((e: any) => e.data?.waypoints?.length > 0);
    expect(routed.length).toBe(1);
    expect(routed[0].data.waypoints).toHaveLength(1);
    const wp = routed[0].data.waypoints[0];
    expect(Number.isFinite(wp.x) && Number.isFinite(wp.y)).toBe(true);

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Designer' })).toBeVisible({ timeout: 8000 });
    await page.getByRole('button', { name: 'Designer' }).click();
    for (let p = 1; p < targetPage; p++) await page.getByRole('button', { name: /Load more/ }).click();
    await page.getByText(name, { exact: false }).first().click();
    await expect(page.locator('.react-flow__edge')).toHaveCount(1, { timeout: 10000 });
  });
});
