import { test, expect } from './fixtures';

/**
 * End-to-end check against the REAL local qwen3:8b model via the protocol
 * proxy (docker/ollama-proxy.py). Not part of the default suite: takes ~100s.
 *   npx playwright test e2e/ai-real-ollama.spec.ts --timeout=300000
 */
test.describe('AI generation with real local model', () => {
  test('natural language -> validated YAML -> designer canvas', async ({ page }) => {
    test.setTimeout(300000);
    await page.goto('/');
    // Landing page is Dashboard; the AI toolbar lives in Designer.
    await page.locator('header button:has-text("Designer")').first().click();
    await expect(page.locator('button:has-text("✦")').first()).toBeVisible();

    await page.locator('button:has-text("✦")').first().click();
    const modal = page.locator('.bg-gray-800.rounded-lg.shadow-2xl');
    await expect(modal).toBeVisible();
    await modal.locator('textarea').fill('请假3天内经理审批，超过3天总监审批');
    await modal.locator('button:has-text("生成"), button:has-text("Generate")').click();

    // Real model takes ~100s; wait generously for the modal to close.
    await expect(modal).toBeHidden({ timeout: 240000 });

    // A draft named after the generated flow should appear + load into canvas.
    await expect(page.locator('.text-gray-300.truncate', { hasText: '请假审批' }).first())
      .toBeVisible({ timeout: 20000 });
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 20000 });
    const count = await page.locator('.react-flow__node').count();
    expect(count).toBeGreaterThanOrEqual(4);
    console.log('[real-ollama] canvas nodes:', count);
  });
});
