import { useEffect, useState, type FormEvent } from 'react';
import { LogIn, UserRound, LockKeyhole, Eye, EyeOff, Loader2, AlertCircle } from 'lucide-react';
import AuthShell, { AuthField } from './AuthShell';
import { listOAuthProviders, login, type LoginUser } from '../api/client';

const OAUTH_ERRORS: Record<string, string> = {
  invalid_state: '登录会话已失效，请重试 / Login session expired, please retry',
  provider_disabled: '该登录方式未启用 / This sign-in method is not enabled',
  exchange_failed: '第三方授权失败，请重试 / Authorization failed, please retry',
  account_conflict: '账号冲突，请联系管理员 / Account conflict, contact admin',
  account_disabled: '账号已被禁用 / Account disabled',
};

function GitHubIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59A14.5 14.5 0 019.5 24c0-1.6.36-3.14.99-4.59l-7.98-6.19A23.9 23.9 0 000 24c0 3.87.93 7.52 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.9l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** Full-screen login gate. Uses the shared split "Grid Auth Form" shell. */
export default function LoginPage({ onSuccess, onRegister, registrationEnabled = true, lang }: {
  onSuccess: (user: LoginUser) => void;
  onRegister?: () => void;
  registrationEnabled?: boolean;
  lang: 'zh' | 'en';
}) {
  const zh = lang === 'zh';
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [providers, setProviders] = useState<string[]>([]);

  // Discover which OAuth buttons to show, and surface the callback's error reason.
  useEffect(() => {
    listOAuthProviders().then(setProviders).catch(() => setProviders([]));
    const params = new URLSearchParams(window.location.search);
    if (params.get('oauth') === 'error') {
      const reason = params.get('reason') || '';
      setError(OAUTH_ERRORS[reason] || (zh ? '第三方登录失败' : 'OAuth login failed'));
      params.delete('oauth');
      params.delete('reason');
      const query = params.toString();
      window.history.replaceState({}, '', window.location.pathname
        + (query ? '?' + query : '') + window.location.hash);
    }
  }, [zh]);

  const oauthSignIn = (provider: string) => {
    window.location.href = `/api/auth/oauth/${provider}`;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError(zh ? '请输入用户名和密码' : 'Enter username and password');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await login(username.trim(), password);
      onSuccess(result.user);
    } catch (err: any) {
      setError(err?.message || (zh ? '登录失败' : 'Login failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      lang={lang}
      mode="login"
      title={zh ? '登录工作区' : 'Sign in to your workspace'}
      subtitle={zh
        ? '使用团队账号继续，会话将在本机安全保存'
        : 'Use your team account — your session is kept securely on this device'}
      footer={
        registrationEnabled && onRegister ? (
          <p className="auth-switch">
            {zh ? '还没有账号？' : 'No account yet?'}{' '}
            <button type="button" onClick={onRegister} className="auth-link">
              {zh ? '立即注册' : 'Sign up'}
            </button>
          </p>
        ) : undefined
      }>
      <form onSubmit={submit}>
        <AuthField icon={UserRound} label={zh ? '用户名' : 'Username'} htmlFor="login-username">
          <input
            id="login-username"
            value={username}
            onChange={e => setUsername(e.target.value)}
            autoComplete="username"
            autoFocus
            placeholder={zh ? '请输入用户名' : 'Enter username'}
            className="auth-input"
          />
        </AuthField>

        <AuthField icon={LockKeyhole} label={zh ? '密码' : 'Password'} htmlFor="login-password">
          <input
            id="login-password"
            type={showPw ? 'text' : 'password'}
            value={password}
            onChange={e => setPassword(e.target.value)}
            autoComplete="current-password"
            placeholder={zh ? '请输入密码' : 'Enter password'}
            className="auth-input auth-input-has-toggle"
          />
          <button
            type="button"
            onClick={() => setShowPw(v => !v)}
            className="auth-toggle"
            title={showPw ? 'Hide' : 'Show'}
            aria-label={showPw ? 'Hide password' : 'Show password'}>
            {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </AuthField>

        {error && (
          <div className="auth-error" role="alert">
            <AlertCircle size={14} strokeWidth={1.9} />
            <span>{error}</span>
          </div>
        )}

        <button type="submit" disabled={busy} className="auth-submit">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <LogIn size={15} strokeWidth={2} />}
          {busy ? (zh ? '登录中...' : 'Signing in...') : (zh ? '登录' : 'Sign in')}
        </button>

        {providers.length > 0 && (
          <>
            <div className="auth-divider">
              <span>{zh ? '或使用第三方账号' : 'Or continue with'}</span>
            </div>
            <div className="auth-oauth-row">
              {providers.includes('github') && (
                <button type="button" className="auth-oauth-btn" onClick={() => oauthSignIn('github')}>
                  <GitHubIcon />
                  <span>GitHub</span>
                </button>
              )}
              {providers.includes('google') && (
                <button type="button" className="auth-oauth-btn" onClick={() => oauthSignIn('google')}>
                  <GoogleIcon />
                  <span>Google</span>
                </button>
              )}
            </div>
          </>
        )}
      </form>
    </AuthShell>
  );
}
