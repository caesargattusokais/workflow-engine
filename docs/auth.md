# Authentication module (`workflow-engine-auth`)

Standalone auth module for the workflow engine. Provides real user login with
strong password hashing and signed, revocable session tokens — replacing the
original "any `X-User-Id` header is trusted" behaviour.

## Why a separate module

- **Boundary is explicit**: users, hashing, tokens and revocation live in one
  place, independent of the engine and the server.
- **Embed anywhere**: it auto-configures when on the classpath; the server
  depends on it as a library (single process, no extra deployment).
- **Secure by default**: the legacy `X-User-Id` header is OFF by default — a
  bare header is not proof of identity. Service callers (MCP, E2E) opt in
  explicitly with `auth.header-compat-enabled=true` or use a Bearer token.

## Quick start (default config)

A few users are seeded from `application.yml` for local development:

| Username | Password   | Roles  |
|----------|------------|--------|
| admin    | admin123   | ADMIN  |
| testuser | test123    | USER   |

Open the web app — you'll be sent to the login page. After signing in, a
session cookie (`wf_session`, HttpOnly + SameSite=Lax) is set and every API
call carries it automatically.

## HTTP API

| Method | Path                | Auth | Purpose |
|--------|---------------------|------|---------|
| POST   | `/api/auth/login`   | no   | `{username, password}` → `{token, user, expiresInSeconds}`, sets cookie |
| POST   | `/api/auth/register`| no   | `{username, password, displayName?, email?}` → same as login, sets cookie, `201` |
| POST   | `/api/auth/logout`  | yes  | revokes token server-side, clears cookie |
| GET    | `/api/auth/me`      | yes  | `{authenticated, user, source}` |
| GET    | `/api/auth/status`  | no   | `{enabled, headerCompat, registrationEnabled}` probe |
| GET    | `/api/auth/oauth/providers` | no | `{providers: ["github","google"]}` — configured providers |
| GET    | `/api/auth/oauth/{provider}` | no | 302 to the provider's authorize page (sets a CSRF `state` cookie) |
| GET    | `/api/auth/oauth/{provider}/callback` | no | verifies `state`, exchanges `code`, signs in, 302s home |

`source` is `token` (cookie / Bearer) or `header` (legacy `X-User-Id`).

### Third-party login (GitHub / Google)

OAuth 2.0 authorization-code flow, implemented with only the JDK HttpClient —
no Spring Security chain. A provider is **active only when both `client-id` and
`client-secret` are set**; with no credentials the button is hidden and nothing
changes. On the browser:

1. The login page fetches `/api/auth/oauth/providers` and renders a button per
   active provider.
2. Clicking it opens `/api/auth/oauth/{provider}`, which sets a short-lived
   HttpOnly `state` cookie and 302s to the provider's authorize URL.
3. The provider redirects back to `{redirect-base}/api/auth/oauth/{provider}/callback`
   with `code` + `state`. The server verifies state (constant-time), exchanges
   the code, resolves the local account, sets `wf_session`, and 302s to `/`.
   The SPA boots up through its existing `/api/auth/me` call — no extra session
   plumbing.

**Identity mapping**: a provider subject becomes a stable local username
`gh_<id>` (GitHub) or `gg_<sub>` (Google). On first login an account with the
same email is reused (so existing password users can link their OAuth identity
without duplication); otherwise a new account is created with a random password
hash — OAuth-only accounts can never be signed in with a password.

**Register these callback URLs** in the provider console (they must match
`redirect-base` verbatim, including scheme/host/port/path):

- GitHub: `{redirect-base}/api/auth/oauth/github/callback`
- Google: `{redirect-base}/api/auth/oauth/google/callback`

**Local mock provider (no internet required)**: GitHub/Google may be unreachable
from a dev machine. A zero-dependency Node mock that mimics GitHub's endpoints
ships at `docker/mock-oauth.js`. Start it, point the provider's endpoints at it,
and the whole authorize → consent → callback → sign-in flow runs offline:

```bat
docker\start-mock-oauth.bat          REM listens on http://localhost:9997
```

Then add to `application-local.yml` (gitignored):

```yaml
auth:
  oauth:
    redirect-base: http://localhost:3000
    github:
      client-id: local-mock
      client-secret: local-mock
      # Browser-visible authorize URL (runs on your machine):
      authorize-url: http://localhost:9997/login/oauth/authorize
      # Server-called endpoints: use host.docker.internal if the app is in Docker,
      # otherwise localhost works when running via mvn spring-boot:run.
      token-url: http://host.docker.internal:9997/login/oauth/access_token
      user-info-url: http://host.docker.internal:9997/user
      email-url: http://host.docker.internal:9997/user/emails
      scopes: [read:user, user:email]
```

Restart the server, open the login page — the GitHub button now appears.
Click it, pick one of the three mock accounts on the consent screen, authorize,
and you land in the app as `gh_90001` / `gh_90002` / `gh_90003`. The mock keeps
codes/tokens in memory only; restarting it simply invalidates in-flight logins.
To switch back to the real provider, delete the four endpoint overrides (blank
falls back to the built-in GitHub/Google URLs).

### Registration

Public self-signup is on by default. Rules enforced server-side:

- Username: 3–32 chars, `[A-Za-z0-9_.-]` only, case-insensitively unique.
- Password: at least `auth.min-password-length` (default 6) chars, BCrypt-hashed.
- New accounts receive only `auth.default-roles` (default `[USER]`) — never ADMIN.
- On success the account is signed in immediately (cookie set, `201` + token body).
- Errors: `400` invalid input, `409` duplicate username, `403` when disabled.

**Persistence**: registered users live in the `auth_user` table via `JdbcUserStore`
(auto-created, self-seeded from `auth.users`) on every non-`memory` profile, so
they survive restarts. The `memory` profile uses the in-memory store (users are
ephemeral — fine for E2E/demo). Disable signup entirely with
`auth.registration-enabled: false` (or `AUTH_REGISTRATION_ENABLED=false`) for
invite-only deployments.

## Configuration

All settings live under `auth.*` (see `application.yml`):

| Key | Default | Meaning |
|-----|---------|---------|
| `auth.enabled` | `true` | master switch |
| `auth.secret` | dev value | **HMAC signing secret — override in production** |
| `auth.token-ttl` | `8h` | token lifetime (`30m`, `8h`, `7d`, …) |
| `auth.cookie-name` | `wf_session` | session cookie name |
| `auth.cookie-secure` | `false` | set `Secure` flag (enable behind HTTPS) |
| `auth.header-compat-enabled` | `false` | accept legacy `X-User-Id` as identity (**off by default — opt in explicitly**) |
| `auth.registration-enabled` | `true` | allow public self-registration |
| `auth.default-roles` | `[USER]` | roles granted to registered users |
| `auth.min-password-length` | `6` | minimum password length on signup |
| `auth.users[*]` | — | bootstrap users |
| `auth.oauth.redirect-base` | `http://localhost:3000` | base URL the browser uses to reach the app; builds OAuth redirect URIs and post-login redirects |
| `auth.oauth.github.*` / `auth.oauth.google.*` | — | `client-id`, `client-secret`, `scopes` (blank credentials → provider hidden) |
| `...authorize-url` / `...token-url` / `...user-info-url` / `...email-url` | built-in real endpoints | endpoint overrides for a local mock provider |

### Production hardening

1. Put real credentials in `application-local.yml` (gitignored) or env vars:
   ```yaml
   auth:
     secret: <long random string, 32+ chars>
     cookie-secure: true
     header-compat-enabled: false
     users:
       - username: alice
         password-hash: '$2a$10$...'   # BCrypt hash, no plaintext in config
         roles: [ADMIN]
   ```
   Generate a hash with any BCrypt tool (e.g. `htpasswd -bnBC 10 "" <password>`).
2. Leave `header-compat-enabled` at its default `false`. A presented token is
   authoritative: an invalid/expired token is rejected outright and never falls
   back to the header, closing the "bad token + `X-User-Id: admin`" escalation.
   For MCP, set `WF_MCP_TOKEN` to a token issued via `/api/auth/login` (the MCP
   server sends it as `Authorization: Bearer`); use `WF_MCP_USER` + header compat
   only in trusted dev/CI. E2E opts in explicitly in `playwright.config.ts`.
3. Terminate TLS at the proxy and keep `cookie-secure: true`.
4. WebSocket handshakes (`/ws/**`) are authenticated by `WsAuthInterceptor` —
   the servlet filter only covers `/api/**`. Browsers send the session cookie on
   the handshake automatically; service callers use Bearer. Per-instance
   channels additionally verify the instance belongs to the caller.

## How it works

- `AuthenticationFilter` resolves identity per request, in priority order:
  1. session cookie `wf_session`
  2. `Authorization: Bearer <token>`
  3. `X-User-Id` header (only when `header-compat-enabled`)
- On success it writes the identity into a `X-User-Id` request header via a
  wrapper — existing controllers and `TenantGuard` need no changes.
- Tokens are compact HMAC-SHA256 signed payloads (`sub`, `jti`, `iat`, `exp`).
  Logout adds the `jti` to an in-process revocation set, so the token dies
  immediately rather than waiting for expiry.
- Passwords are BCrypt-hashed on load; plaintext values in config are never
  retained.

> **Note:** the revocation set is in-memory. On server restart, tokens issued
> before the restart remain valid until expiry (their signature/expiry are
> still checked). For cross-restart revocation, back the set with Redis — the
> hook is `TokenService.revoke/verify`.

## Tests

- `workflow-engine-auth`: `AuthModuleTest` — hashing, token round-trip,
  tamper/expiry/revocation.
- `workflow-engine-server`: `AuthIntegrationTest` — filter paths, header
  fallback, compat switch, public endpoints.
- Web E2E: `auth-login.spec.ts` (browser flow) + `auth.spec.ts` (API).
