import { test, expect } from './fixtures';

/**
 * Adjustable edges: selecting an edge shows a drag handle; dragging it writes
 * bend geometry (curvature / offset) into data so it survives draft reload.
 */
test.describe('Edge geometry handles', () => {
  test('dragging the handle changes bend data and persists in the draft', async ({ page, api }) => {
    const name = `Bend Test ${Date.now()}`;
    const draft = await api.importDraft(name,
      [
        { id: 'a', type: 'startEvent', position: { x: 120, y: 160 }, data: { name: 'Start' } },
        { id: 'b', type: 'userTask', position: { x: 420, y: 260 }, data: { name: 'Review', assignee: 'u' } },
        { id: 'c', type: 'endEvent', position: { x: 720, y: 160 }, data: { name: 'End' } },
      ],
      [
        { id: 'e1', source: 'a', target: 'b', data: { edgeType: 'direct' } },
        { id: 'e2', source: 'b', target: 'c', data: { edgeType: 'direct' } },
      ]);

    let targetPage = 1;
    for (let p = 1; p <= 30; p++) {
      const r: any = await api.listDrafts(p, 10);
      if ((r.items || r).some((d: any) => d.id === draft.id)) { targetPage = p; break; }
    }

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Designer' })).toBeVisible({ timeout: 8000 });
    await page.getByRole('button', { name: 'Designer' }).click();
    for (let p = 1; p < targetPage; p++) {
      await page.getByRole('button', { name: /Load more/ }).click();
    }
    await page.getByText(name, { exact: false }).first().click();
    await expect(page.locator('.react-flow__edge')).toHaveCount(2, { timeout: 10000 });

    // Switch to curve so the handle adjusts curvature (smoothstep also works).
    await page.locator('svg[aria-label="default"]').first().click();
    await expect.poll(async () =>
      page.locator('.react-flow__edge').first().getAttribute('class')).toContain('edge-default');

    // Select the first rendered edge — handle appears only for selected edges.
    const firstEdgePath = page.locator('.react-flow__edge').first().locator('.react-flow__edge-path');
    await firstEdgePath.click({ force: true });
    const handle = page.locator('[data-edge-handle] > div').first();
    await expect(handle).toBeVisible({ timeout: 5000 });

    const box = await handle.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + 60, box!.y + 40, { steps: 8 });
    await page.mouse.up();

    // Autosave debounce is 10s; wait a bit longer to be safe.
    await page.waitForTimeout(11500);
    const saved: any = await api.getDraft(draft.id);
    const bent = saved.edges.filter((e: any) => e.data?.bend?.curvature && e.data.bend.curvature !== 0.25);
    expect(bent.length).toBeGreaterThan(0);
    console.log('[bend] persisted:', JSON.stringify(bent[0].data.bend));
  });
});
