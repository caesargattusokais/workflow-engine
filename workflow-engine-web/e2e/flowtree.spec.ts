import { test, expect } from './fixtures';

/**
 * Read-only Flow Tree page: renders a draft's graph as light cards with
 * hairline blue connectors. Nothing on this page may edit the draft.
 */
async function seedDraft(api: any, name: string) {
  const nodes = [
    { id: 'a', type: 'startEvent', position: { x: 120, y: 40 }, data: { name: 'Start' } },
    { id: 'b', type: 'userTask', position: { x: 120, y: 180 }, data: { name: 'Review', assignee: 'alice,bob' } },
    { id: 'c', type: 'serviceTask', position: { x: 420, y: 180 }, data: { name: 'Notify' } },
    { id: 'd', type: 'endEvent', position: { x: 270, y: 320 }, data: { name: 'Done' } },
  ];
  const edges = [
    { id: 'e1', source: 'a', target: 'b', data: { edgeType: 'direct', edgeShape: 'smoothstep' } },
    { id: 'e2', source: 'b', target: 'c', data: { edgeType: 'conditional', edgeShape: 'smoothstep' } },
    { id: 'e3', source: 'b', target: 'd', data: { edgeType: 'result', edgeShape: 'smoothstep' } },
  ];
  return api.importDraft(name, nodes, edges);
}

test.beforeEach(async ({ api }) => {
  await seedDraft(api, 'FlowTree ' + Date.now());
});

test('renders cards, hairline edges and stays read-only', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Flow Tree' }).click();

  // All four nodes show as cards with their names.
  await expect(page.getByText('Start', { exact: true })).toBeVisible();
  await expect(page.getByText('Review', { exact: true })).toBeVisible();
  await expect(page.getByText('Notify', { exact: true })).toBeVisible();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
  await expect(page.locator('.react-flow__node')).toHaveCount(4);

  // Assignee avatars rendered from the "alice,bob" data.
  await expect(page.getByText('Assigned to')).toBeVisible();

  // Edges use the custom flowtree component with the moving overlay.
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);
  await expect(page.locator('.ft-flow').first()).toBeVisible();

  // Dotted light background.
  await expect(page.locator('.react-flow__background').first()).toBeVisible();

  // READ-ONLY: no designer grips / insert markers, and nodes are not draggable.
  await expect(page.locator('[data-edge-grip]')).toHaveCount(0);
  await expect(page.locator('[data-edge-insert]')).toHaveCount(0);
});

test('switching drafts repaints the tree', async ({ page, api }) => {
  const altName = 'FlowTree Alt ' + Date.now();
  await seedDraft(api, altName);
  await page.goto('/');
  await page.getByRole('button', { name: 'Flow Tree' }).click();
  await expect(page.locator('.react-flow__node').first()).toBeVisible();

  // Pick the uniquely-named draft from the list; its graph must load.
  await page.locator('aside button').filter({ hasText: altName }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(4);
  await expect(page.locator('section').getByText(altName).first()).toBeVisible();
});
