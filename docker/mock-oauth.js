#!/usr/bin/env node
/**
 * Local OAuth provider that mimics GitHub's endpoints, for offline end-to-end
 * testing of the app's GitHub login without reaching github.com.
 *
 *   node docker/mock-oauth.js [port]        (default 9997)
 *
 * Endpoints (GitHub-compatible):
 *   GET  /login/oauth/authorize?client_id=...&redirect_uri=...&state=...&scope=...
 *        -> renders a consent page; clicking "Authorize" 302s to
 *           redirect_uri?code=...&state=...
 *   POST /login/oauth/access_token  (client_id, client_secret, code, redirect_uri)
 *        -> { access_token, token_type, scope }
 *   GET  /user            Authorization: Bearer <token>
 *        -> { id, login, name, email, avatar_url }
 *   GET  /user/emails     Authorization: Bearer <token>
 *        -> [ { email, primary, verified } ]
 *
 * No external dependencies — uses only Node's stdlib. State/code/token are
 * kept in memory; restarting the process simply invalidates them.
 */
'use strict';

const http = require('http');
const { URL } = require('url');

const PORT = Number(process.argv[2] || 9997);

// Accounts presented on the consent screen. `id` is the stable provider subject.
const ACCOUNTS = [
  { id: '90001', login: 'mock-alice', name: 'Mock Alice', email: 'mock-alice@example.com' },
  { id: '90002', login: 'mock-bob',   name: 'Mock Bob',   email: 'mock-bob@example.com' },
  { id: '90003', login: 'mock-admin', name: 'Mock Admin', email: 'mock-admin@example.com' },
];

const codes = new Map();   // code -> { subjectIndex, redirectUri, state }
const tokens = new Map();  // token -> subjectIndex

function htmlEscape(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json;charset=UTF-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function sendHtml(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'text/html;charset=UTF-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function consentPage(redirectUri, state, clientId, scope) {
  const options = ACCOUNTS.map((a, i) => `
    <label class="acct">
      <input type="radio" name="account" value="${i}" ${i === 0 ? 'checked' : ''}>
      <span class="who"><b>${htmlEscape(a.name)}</b> <em>@${htmlEscape(a.login)}</em></span>
      <span class="mail">${htmlEscape(a.email)}</span>
    </label>`).join('');

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Local OAuth · Authorize</title>
<style>
  :root{color-scheme:light}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
    font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f1f5f9;color:#0f172a}
  .card{width:min(440px,92vw);background:#fff;border:1px solid #e2e8f0;border-radius:16px;
    box-shadow:0 12px 40px rgba(15,23,42,.10);overflow:hidden}
  .top{padding:22px 24px 16px;border-bottom:1px solid #f1f5f9}
  .badge{display:inline-flex;align-items:center;gap:8px;font-size:11px;font-weight:600;
    color:#2563eb;background:#eff6ff;border:1px solid #dbeafe;border-radius:999px;padding:4px 10px}
  h1{font-size:18px;margin:14px 0 6px;font-weight:650}
  p{font-size:12.5px;color:#64748b;margin:0;line-height:1.6}
  code{font-size:11px;background:#f1f5f9;border-radius:4px;padding:1px 5px;word-break:break-all}
  .body{padding:16px 24px}
  .acct{display:flex;align-items:center;gap:10px;padding:11px 12px;border:1px solid #e2e8f0;
    border-radius:10px;margin-bottom:8px;cursor:pointer;font-size:13px}
  .acct:hover{border-color:#93c5fd;background:#f8fbff}
  .who{flex:1}.who b{font-weight:600}.who em{font-style:normal;color:#94a3b8;font-size:11px;margin-left:4px}
  .mail{font-size:11px;color:#64748b}
  .foot{padding:16px 24px 22px;display:flex;gap:10px}
  button{flex:1;padding:11px;border-radius:10px;border:1px solid #e2e8f0;font-size:13px;
    font-weight:600;cursor:pointer;background:#f8fafc;color:#334155}
  button.primary{background:#2563eb;border-color:#2563eb;color:#fff}
  button:hover{filter:brightness(.97)}
  .hint{font-size:10.5px;color:#94a3b8;text-align:center;padding:0 24px 18px}
</style></head><body>
  <div class="card">
    <div class="top">
      <span class="badge">Local mock provider</span>
      <h1>Authorize <b>FlowForge</b></h1>
      <p>Choose an identity to sign in with. No request leaves this machine.</p>
    </div>
    <form method="post" action="/login/oauth/authorize">
      <input type="hidden" name="redirect_uri" value="${htmlEscape(redirectUri)}">
      <input type="hidden" name="state" value="${htmlEscape(state)}">
      <input type="hidden" name="client_id" value="${htmlEscape(clientId)}">
      <input type="hidden" name="scope" value="${htmlEscape(scope)}">
      <div class="body">${options}</div>
      <div class="foot">
        <button type="submit" name="decision" value="deny">Deny</button>
        <button class="primary" type="submit" name="decision" value="allow">Authorize</button>
      </div>
    </form>
    <div class="hint">redirect_uri: <code>${htmlEscape(redirectUri)}</code></div>
  </div>
</body></html>`;
}

function bodyParams(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', c => { data += c; });
    req.on('end', () => {
      const params = new URLSearchParams(data);
      resolve(Object.fromEntries(params.entries()));
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const path = url.pathname;

  try {
    // ── Authorize: consent screen (GET) + submit (POST) ──────────────
    if (path === '/login/oauth/authorize' && req.method === 'GET') {
      const redirectUri = url.searchParams.get('redirect_uri') || '';
      const state = url.searchParams.get('state') || '';
      const clientId = url.searchParams.get('client_id') || '';
      const scope = url.searchParams.get('scope') || '';
      if (!redirectUri) return sendHtml(res, 400, '<h3>Missing redirect_uri</h3>');
      return sendHtml(res, 200, consentPage(redirectUri, state, clientId, scope));
    }

    if (path === '/login/oauth/authorize' && req.method === 'POST') {
      const p = await bodyParams(req);
      const redirectUri = p.redirect_uri || '';
      const state = p.state || '';
      if (p.decision !== 'allow') {
        const sep = redirectUri.includes('?') ? '&' : '?';
        res.writeHead(302, { Location: `${redirectUri}${sep}error=access_denied&state=${encodeURIComponent(state)}` });
        return res.end();
      }
      const idx = Math.min(Math.max(Number(p.account || 0), 0), ACCOUNTS.length - 1);
      const code = 'mockcode_' + Math.random().toString(36).slice(2, 12);
      codes.set(code, { idx, redirectUri, state });
      const sep = redirectUri.includes('?') ? '&' : '?';
      const loc = `${redirectUri}${sep}code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`;
      console.log(`[authorize] issued code ${code} for ${ACCOUNTS[idx].login} -> ${loc}`);
      res.writeHead(302, { Location: loc });
      return res.end();
    }

    // ── Token exchange ───────────────────────────────────────────────
    if (path === '/login/oauth/access_token' && req.method === 'POST') {
      const p = await bodyParams(req);
      const entry = codes.get(p.code);
      if (!entry) return json(res, 400, { error: 'bad_verification_code' });
      // Minimal validation: echo redirect_uri if provided.
      if (p.redirect_uri && p.redirect_uri !== entry.redirectUri) {
        return json(res, 400, { error: 'incorrect_client_credentials' });
      }
      codes.delete(p.code); // single-use
      const token = 'mocktoken_' + Math.random().toString(36).slice(2, 12);
      tokens.set(token, entry.idx);
      console.log(`[token] code ${p.code} -> token ${token}`);
      return json(res, 200, {
        access_token: token,
        token_type: 'bearer',
        scope: p.scope || 'read:user,user:email'
      });
    }

    // ── Profile endpoints ────────────────────────────────────────────
    if (path === '/user' && req.method === 'GET') {
      const idx = tokenIndex(req);
      if (idx == null) return json(res, 401, { message: 'Bad credentials' });
      const a = ACCOUNTS[idx];
      return json(res, 200, {
        id: a.id, login: a.login, name: a.name, email: a.email,
        avatar_url: `https://example.invalid/${a.login}.png`
      });
    }

    if (path === '/user/emails' && req.method === 'GET') {
      const idx = tokenIndex(req);
      if (idx == null) return json(res, 401, { message: 'Bad credentials' });
      return json(res, 200, [{ email: ACCOUNTS[idx].email, primary: true, verified: true }]);
    }

    if (path === '/') {
      return sendHtml(res, 200, `<!doctype html><html><body style="font-family:system-ui;padding:32px">
<h2>Local mock OAuth provider</h2><p>Listening on port ${PORT}. Ready for GitHub-style authorize/token/profile requests.</p>
<pre style="background:#f1f5f9;padding:14px;border-radius:8px;font-size:12px">GET  /login/oauth/authorize
POST /login/oauth/access_token
GET  /user
GET  /user/emails</pre></body></html>`);
    }

    return json(res, 404, { error: 'not_found', path });
  } catch (e) {
    console.error('[error]', e);
    return json(res, 500, { error: 'internal', message: String(e) });
  }
});

function tokenIndex(req) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return null;
  const idx = tokens.get(h.slice(7).trim());
  return idx == null ? null : idx;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Local mock OAuth provider listening on http://localhost:${PORT}`);
  console.log('Accounts:');
  ACCOUNTS.forEach((a, i) => console.log(`  [${i}] ${a.login} <${a.email}>  id=${a.id}`));
});
