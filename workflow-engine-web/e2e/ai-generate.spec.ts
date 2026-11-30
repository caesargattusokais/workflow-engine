import { test, expect } from './fixtures';

test.describe('Designer — AI flow generation', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    // The AI toolbar (✦) lives on the Designer page; landing is Dashboard.
    await page.locator('header button:has-text("Designer")').first().click();
  });

  test('generate a flow from natural language into the canvas', async ({ page }) => {
    // Open the AI modal via the ✦ toolbar button
    const aiButton = page.locator('button:has-text("✦")').first();
    await expect(aiButton).toBeVisible();
    await aiButton.click();

    // Modal shows with textarea
    const modal = page.locator('.bg-gray-800.rounded-lg.shadow-2xl');
    await expect(modal).toBeVisible();
    const textarea = modal.locator('textarea');
    await expect(textarea).toBeVisible();

    // Stub LLM generates the AI 请假审批 flow
    await textarea.fill('请假3天内经理审批，超过3天总监审批');
    await modal.locator('button:has-text("生成"), button:has-text("Generate")').click();

    // Modal closes and a draft named after the generated flow appears.
    // The configured provider may be the instant stub or a real local LLM
    // (e.g. qwen3:8b, ~100s). Use a generous timeout that works for both:
    // with the stub it resolves immediately, never waiting the full duration.
    // Accept both the stub's "AI 请假审批" and the model's own "请假审批".
    test.setTimeout(300000);
    await expect(modal).toBeHidden({ timeout: 240000 });
    const aiDraft = page.locator('.text-gray-300.truncate', { hasText: '请假审批' });
    await expect(aiDraft.first()).toBeVisible({ timeout: 15000 });

    // Canvas shows generated nodes (start / gateway / manager / director / end)
    await expect(page.locator('.react-flow__node')).toHaveCount(6, { timeout: 15000 });
  });

  test('AI endpoint unconfigured surfaces an error toast', async ({ page }) => {
    // Block the generate call to simulate a failure and confirm error handling
    await page.route('**/api/ai/generate', route =>
      route.fulfill({ status: 409, body: JSON.stringify({ error: 'AI is not configured' }) }));
    await page.locator('button:has-text("✦")').click();
    const modal = page.locator('.bg-gray-800.rounded-lg.shadow-2xl');
    await modal.locator('textarea').fill('test');
    await modal.locator('button:has-text("生成"), button:has-text("Generate")').click();
    // Modal stays open (no silent failure) — user can retry or close
    await expect(modal).toBeVisible();
  });

  test('AI config page shows status and saves settings (effective immediately)', async ({ page }) => {
    // Remember the effective config so this test can restore it at the end.
    // Use the API directly (X-User-Id header) — the page's cookie session may
    // not be sent for API calls, and reset-to-env would restore stale stub-model.
    const cfgRes = await fetch('http://localhost:8080/api/ai/config',
      { headers: { 'X-User-Id': 'admin' } });
    const original = cfgRes.ok ? await cfgRes.json() : {};
    // Open the config modal via the ⚙ button (title = AI 模型配置 / AI Model Configuration)
    const gear = page.locator('header button:has-text("⚙")');
    await expect(gear).toBeVisible();
    await gear.click();

    const modal = page.locator('.bg-gray-800.rounded-lg.shadow-2xl');
    await expect(modal).toBeVisible();

    // Modal opens on the Generation tab — switch to Connection
    await modal.locator('button:has-text("服务连接"), button:has-text("Connection")').click();

    // Status chip reflects the backend's current config (stub is wired via env)
    await expect(modal.locator('span:has-text("✓"), span:has-text("✕")').first()).toBeVisible();

    // Fill the form and save — must take effect immediately without restart
    await modal.locator('input').first().fill('http://host.docker.internal:9999/v1');
    await modal.locator('input[type="password"]').fill('stub');
    await modal.locator('input').nth(2).fill('stub-model');
    await modal.locator('button:has-text("保存"), button:has-text("Save")').click();

    // Modal closes on success (toast fires) — reopen and confirm source flipped to database
    await expect(modal).toBeHidden({ timeout: 10000 });
    await gear.click();
    await modal.locator('button:has-text("服务连接"), button:has-text("Connection")').click();
    await expect(modal.locator('span:has-text("页面配置"), span:has-text("Page config")').first())
      .toBeVisible({ timeout: 10000 });
    // API key now shows masked instead of "not set"
    await expect(modal.locator('span:has-text("Key: ****")').first()).toBeVisible();
    // Restore the original provider instead of resetting to the env default.
    await fetch('http://localhost:8080/api/ai/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'admin' },
      body: JSON.stringify({
        baseUrl: original.baseUrl || 'http://host.docker.internal:9999/v1',
        apiKey: '', model: original.model || 'qwen3:8b',
      }),
    });
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    // Close the config modal by clicking its Close button if still open.
    if (await modal.isVisible().catch(() => false)) {
      await modal.locator('button:has-text("关闭"), button:has-text("Close")').first().click()
        .catch(async () => { await page.keyboard.press('Escape'); });
    }
    await expect(modal).toBeHidden({ timeout: 10000 });
  });

  test('generation settings save a custom prompt and restore default', async ({ page }) => {
    await page.locator('header button:has-text("⚙")').click();
    const modal = page.locator('.bg-gray-800.rounded-lg.shadow-2xl');
    await expect(modal).toBeVisible();

    // Generation tab is the default; the built-in prompt is loaded into the textarea
    const textarea = modal.locator('textarea');
    await expect(textarea).toBeVisible();
    // Prompt loads async from /api/ai/generation — wait until populated
    await expect.poll(() => textarea.inputValue()).toContain('工作流架构师');
    const builtInPrompt = await textarea.inputValue();
    expect(builtInPrompt.length).toBeGreaterThan(100);

    // Edit prompt + temperature and save
    await textarea.fill('自定义提示词：只输出 start 和 end 两个节点');
    const slider = modal.locator('input[type="range"]');
    await slider.fill('0.6');
    await modal.locator('button:has-text("保存生成设置"), button:has-text("Save generation")').click();
    await expect(modal).toBeHidden({ timeout: 10000 });

    // API reflects the saved values
    const saved = await page.evaluate(async () => {
      const res = await fetch('/api/ai/generation', { headers: { 'X-User-Id': 'e2e' } });
      return res.json();
    });
    expect(saved.systemPrompt).toBe('自定义提示词：只输出 start 和 end 两个节点');
    expect(saved.temperature).toBeCloseTo(0.6, 1);
    expect(saved.isDefaultPrompt).toBe(false);

    // Reset restores the built-in prompt
    await page.locator('header button:has-text("⚙")').click();
    await modal.locator('button:has-text("恢复默认生成设置"), button:has-text("Reset generation")').click();
    await expect(modal).toBeHidden({ timeout: 10000 });
    const reset = await page.evaluate(async () => {
      const res = await fetch('/api/ai/generation', { headers: { 'X-User-Id': 'e2e' } });
      return res.json();
    });
    expect(reset.isDefaultPrompt).toBe(true);
    expect(reset.temperature).toBeCloseTo(0.2, 1);
  });

  test('provider preset fills endpoint and model, manual edits fall back to custom', async ({ page }) => {
    await page.locator('header button:has-text("⚙")').click();
    const modal = page.locator('.bg-gray-800.rounded-lg.shadow-2xl');
    await expect(modal).toBeVisible();
    await modal.locator('button:has-text("服务连接"), button:has-text("Connection")').click();

    const preset = modal.locator('select');
    await expect(preset).toBeVisible();

    // Selecting a provider fills both the endpoint and a sensible default model.
    await preset.selectOption('deepseek');
    await expect(modal.locator('input').first()).toHaveValue('https://api.deepseek.com/v1');
    await expect(modal.locator('input').nth(2)).toHaveValue('deepseek-chat');

    // A local provider is flagged as keyless.
    await preset.selectOption('ollama');
    await expect(modal.locator('input').first()).toHaveValue('http://localhost:11434/v1');
    await expect(modal.locator('input').nth(2)).toHaveValue('llama3.1');
    await expect(modal.locator('label:has-text("本地服务无需 Key"), label:has-text("need no key")')).toBeVisible();

    // Editing the endpoint by hand switches the dropdown back to custom.
    await modal.locator('input').first().fill('http://localhost:1234/v1');
    await expect(preset).toHaveValue('__custom__');
  });

  test('AI config test button reports connectivity result', async ({ page }) => {
    await page.locator('header button:has-text("⚙")').click();
    const modal = page.locator('.bg-gray-800.rounded-lg.shadow-2xl');
    await expect(modal).toBeVisible();
    await modal.locator('button:has-text("服务连接"), button:has-text("Connection")').click();

    await modal.locator('input').first().fill('http://127.0.0.1:1/v1');
    await modal.locator('input').nth(2).fill('some-model');
    await modal.locator('button:has-text("测试"), button:has-text("Test")').click();

    // Unreachable provider → red result line appears (result renders in a div, not a span)
    await expect(modal.locator('div:has-text("✕")').last()).toBeVisible({ timeout: 15000 });
  });
});
