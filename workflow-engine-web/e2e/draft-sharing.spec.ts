import { test, expect, ApiClient } from './fixtures';

const ALPHA = 'group-alpha';
const BETA = 'group-beta';

/**
 * Sharing a draft into another group creates a copy there (the original stays
 * where it was). The target must be a group the caller actually belongs to.
 */
test('share creates a copy in the target group and leaves the original untouched', async () => {
  // No declared group scope: the source is a private draft, only visible here.
  const privateAdmin = new ApiClient('admin');
  const tag = `${Date.now()}`;
  const src = await privateAdmin.createDraft(`share-src-${tag}`);

  const copy = await privateAdmin.shareDraft(src.id, ALPHA);
  expect(copy.id).not.toBe(src.id);
  expect(copy.name).toContain('(Shared)');

  const privateNames = (await privateAdmin.listDrafts(1, 100)).items.map((d: any) => d.name);
  expect(privateNames).toContain(`share-src-${tag}`);
  expect(privateNames).not.toContain(copy.name);

  const inAlpha = new ApiClient('admin', [ALPHA, BETA], ALPHA);
  const alphaNames = (await inAlpha.listDrafts(1, 100)).items.map((d: any) => d.name);
  expect(alphaNames).toContain(copy.name);
  expect(alphaNames).not.toContain(`share-src-${tag}`);

  // The same draft can be shared into a second group.
  const second = await privateAdmin.shareDraft(src.id, BETA);
  const inBeta = new ApiClient('admin', [ALPHA, BETA], BETA);
  expect((await inBeta.listDrafts(1, 100)).items.map((d: any) => d.name)).toContain(second.name);
  expect(second.name).toContain('(Shared 2)');
});

test('sharing to a group the caller is not a member of is rejected', async () => {
  const admin = new ApiClient('admin');
  const src = await admin.createDraft(`share-guard-${Date.now()}`);
  await expect(admin.shareDraft(src.id, 'group-not-mine')).rejects.toThrow(/403/);
  await expect(admin.shareDraft(src.id, 'group-not-mine', 'move')).rejects.toThrow(/400|暂不支持/);
});

test('sharing a draft back into its own group is rejected', async () => {
  const inAlpha = new ApiClient('admin', [ALPHA, BETA], ALPHA);
  const src = await inAlpha.createDraft(`share-same-group-${Date.now()}`);
  await expect(inAlpha.shareDraft(src.id, ALPHA)).rejects.toThrow(/409|草稿已在该群中/);
});

test('compat callers can share using their declared groups', async () => {
  // Compat users are not in UserStore, so membership comes from X-Group-Ids.
  const sharer = new ApiClient('compat-sharer', [ALPHA, BETA], ALPHA); // source drafted inside ALPHA
  const src = await sharer.createDraft(`share-compat-${Date.now()}`);
  const copy = await sharer.shareDraft(src.id, BETA);
  const inBeta = new ApiClient('compat-sharer', [ALPHA, BETA], BETA);
  expect((await inBeta.listDrafts(1, 100)).items.map((d: any) => d.name)).toContain(copy.name);
});

test('draft context menu offers Share to group', async ({ page }) => {
  await page.goto('/');
  await page.click('button:has-text("+ New")');
  await page.waitForTimeout(800);
  const draft = page.locator('.text-gray-300.truncate').first();
  await draft.click({ button: 'right' });
  const share = page.locator('.fixed.z-50 button:has-text("Share to group"), .fixed.z-50 button:has-text("分享到群")');
  await expect(share).toBeVisible();
  await share.click();
  await expect(page.locator('h3:has-text("Share"), h3:has-text("分享")')).toBeVisible();
});

test('share picker excludes the current group', async ({ page }) => {
  await page.goto('/');
  // Pretend the header selected group-alpha, then reload the designer.
  await page.evaluate(() => localStorage.setItem('groupId', 'group-alpha'));
  await page.reload();
  await page.waitForTimeout(800);
  const draft = page.locator('.text-gray-300.truncate').first();
  await draft.click({ button: 'right' });
  await page.locator('.fixed.z-50 button:has-text("Share to group"), .fixed.z-50 button:has-text("分享到群")').click();
  const modal = page.locator('div.fixed.inset-0.z-50');
  await expect(modal).toBeVisible();
  await expect(modal.locator('button:has-text("group-alpha")')).toHaveCount(0);
});
