import { defineConfig, devices } from '@playwright/test';

// Allow the API server to run on a spare port when 8080 is occupied by a
// separate deployment (e.g. the docker-compose stack used for manual checks).
const API_PORT = Number(process.env.E2E_API_PORT || 8080);
const UI_PORT = Number(process.env.E2E_UI_PORT || 3000);

// E2E_MOCK_OAUTH=1 wires the GitHub provider to the local mock OAuth service
// (docker/mock-oauth.js) so the full authorize → consent → callback → sign-in
// flow runs offline. Without it the provider stays unconfigured, matching prod.
const MOCK_OAUTH = process.env.E2E_MOCK_OAUTH === '1';
const MOCK_OAUTH_PORT = Number(process.env.E2E_MOCK_OAUTH_PORT || 9997);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? 'html' : 'list',
  timeout: 30000,
  expect: { timeout: 10000 },
  globalSetup: './e2e/global-setup',

  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Pin the UI language: the app auto-detects from navigator.language,
        // and without this Chromium inherits the OS locale (zh-CN on dev
        // machines), breaking the English text selectors most specs rely on.
        locale: 'en',
        baseURL: `http://localhost:${UI_PORT}`,
        storageState: 'e2e/.auth.json',
      },
    },
  ],

  webServer: [
    {
      // Stub OpenAI-compatible LLM used by the AI designer specs. Set
      // STUB_REJECT_TEMPERATURE=1 to make it behave like an o-series / GPT-5
      // model that rejects `temperature`, exercising the client fallback.
      command: 'node ../docker/stub-llm.js',
      port: 9999,
      timeout: 15000,
      reuseExistingServer: !process.env.CI,
    },
    {
      // Deliberately the in-memory profile: the specs assert engine behaviour,
      // not persistence. Pointing them at a MySQL-backed server makes every
      // write wait on binlog fsync and the suite times out.
      command: 'java -jar ../workflow-engine-server/target/workflow-engine-server-1.0.0-SNAPSHOT.jar '
        + `--spring.profiles.active=memory,mock-ldap --server.port=${API_PORT} `
        // E2E API helpers use the legacy X-User-Id header to switch tenants.
        // Opt in explicitly here; production defaults to header-compat disabled.
        + '--auth.header-compat-enabled=true '
        + '--ai.base-url=http://127.0.0.1:9999/v1 --ai.api-key=stub --ai.model=stub-model'
        + (MOCK_OAUTH ? ' '
          + '--auth.oauth.redirect-base=http://localhost:' + UI_PORT + ' '
          + '--auth.oauth.github.client-id=local-mock '
          + '--auth.oauth.github.client-secret=local-mock '
          + `--auth.oauth.github.authorize-url=http://localhost:${MOCK_OAUTH_PORT}/login/oauth/authorize `
          + `--auth.oauth.github.token-url=http://localhost:${MOCK_OAUTH_PORT}/login/oauth/access_token `
          + `--auth.oauth.github.user-info-url=http://localhost:${MOCK_OAUTH_PORT}/user `
          + `--auth.oauth.github.email-url=http://localhost:${MOCK_OAUTH_PORT}/user/emails `
          + '--auth.oauth.github.scopes=read:user,user:email'
          : ''),
      port: API_PORT,
      timeout: 30000,
      reuseExistingServer: !process.env.CI,
    },
    ...(MOCK_OAUTH ? [{
      // GitHub-compatible local OAuth provider (docker/mock-oauth.js).
      command: `node ../docker/mock-oauth.js ${MOCK_OAUTH_PORT}`,
      port: MOCK_OAUTH_PORT,
      timeout: 15000,
      reuseExistingServer: !process.env.CI,
    }] : []),
    {
      command: 'npm run dev',
      port: UI_PORT,
      timeout: 15000,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
