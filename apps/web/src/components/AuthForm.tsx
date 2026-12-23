import { useEffect, useState } from 'react';
import { TurnstileWidget } from './Turnstile';

type Mode = 'login' | 'register';
type Labels = {
  identifier: string; email: string; username: string; password: string; repeat: string;
  signIn: string; register: string; forgot: string; noAccount: string; haveAccount: string;
  goRegister: string; goSignIn: string; or: string; google: string;
  checkEmailTitle: string; checkEmailNote: string;
  errors: Record<string, string>;
};

export default function AuthForm({ locale, initialMode, returnTo, labels }: { locale: string; initialMode: Mode; returnTo: string; labels: Labels; }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [pwd, setPwd] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileSiteKey, setTurnstileSiteKey] = useState('');
  const [turnstileRequired, setTurnstileRequired] = useState(false);
  const [clientId, setClientId] = useState('');
  const [turnstileKey, setTurnstileKey] = useState(0);

  useEffect(() => {
    fetch('/api/auth/config')
      .then((r) => r.json())
      .then((cfg: any) => {
        const siteKey = cfg?.turnstile?.site_key || '';
        const enabled = Boolean(cfg?.turnstile?.enabled && siteKey);
        setTurnstileSiteKey(enabled ? siteKey : '');
        setTurnstileRequired(Boolean(cfg?.turnstile?.required && enabled));
        setClientId(typeof cfg?.client_id === 'string' ? cfg.client_id : '');
      })
      .catch(() => {});
  }, []);

  function tError(code: string, fallback?: string) {
    return labels.errors[code] || fallback || labels.errors.generic || 'Something went wrong.';
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    if (turnstileRequired && !turnstileToken) {
      setError(labels.errors.generic || 'Please complete the verification.');
      return;
    }
    setPending(true);
    // window.umami is injected by the deferred tracker script (not in lib DOM types).
    const w = window as unknown as { umami?: { track: (e: string, d?: Record<string, unknown>) => void } };
    w.umami?.track('auth_submit', { mode });
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const payload: Record<string, unknown> = mode === 'login'
        ? { identifier, password: pwd, returnTo, turnstile_token: turnstileToken || undefined }
        : { email, username: username || undefined, password: pwd, repeat, returnTo, turnstile_token: turnstileToken || undefined };
      const res = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(tError(data.error, data.error_description));
        setTurnstileKey((k) => k + 1);
        setTurnstileToken('');
        return;
      }
      if (data.status === 'pending_verification') {
        setPendingEmail(email);
        return;
      }
      window.location.href = data.redirectTo || '/app/';
    } catch {
      setError(labels.errors.network || 'Network error.');
    } finally {
      setPending(false);
    }
  }

  if (pendingEmail) {
    return (
      <div className="auth-pending">
        <div className="pending-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 6h16v12H4z"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>
        </div>
        <h2>{labels.checkEmailTitle}</h2>
        <p className="muted">{labels.checkEmailNote.replace('{email}', pendingEmail)}</p>
      </div>
    );
  }

  return (
    <div className="auth-form-wrap">
      <div className="auth-tabs" role="tablist" aria-label="Auth mode">
        <button type="button" role="tab" aria-selected={mode === 'login'} className={`auth-tab ${mode === 'login' ? 'active' : ''}`} onClick={() => { setMode('login'); setError(''); setTurnstileToken(''); }}>{labels.signIn}</button>
        <button type="button" role="tab" aria-selected={mode === 'register'} className={`auth-tab ${mode === 'register' ? 'active' : ''}`} onClick={() => { setMode('register'); setError(''); setTurnstileToken(''); }}>{labels.register}</button>
      </div>

      <a className="btn ghost auth-google" href={`/api/auth/google?returnTo=${encodeURIComponent(returnTo)}`}>
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.5c-.2 1.3-1 2.4-2.1 3.1v2.6h3.4c2-1.8 3-4.5 3-7.5Z"/><path fill="#34A853" d="M12 22c2.7 0 5-0.9 6.8-2.4l-3.4-2.6c-.9.6-2.1 1-3.4 1-2.6 0-4.8-1.8-5.6-4.2H3v2.7C4.7 19.8 8.1 22 12 22Z"/><path fill="#FBBC05" d="M6.4 13.8A6 6 0 0 1 6.1 12c0-.6.1-1.2.3-1.8V7.5H3A10 10 0 0 0 2 12c0 1.6.4 3.1 1 4.5l3.4-2.7Z"/><path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.9 1.5l2.9-2.9C17 2.9 14.7 2 12 2 8.1 2 4.7 4.2 3 7.5l3.4 2.7c.8-2.4 3-4.2 5.6-4.2Z"/></svg>
        <span>{labels.google}</span>
      </a>

      <div className="auth-divider"><span>{labels.or}</span></div>

      <form className="auth-form" onSubmit={submit}>
        {mode === 'login' ? (
          <label className="field">
            <span>{labels.identifier}</span>
            <input className="input" type="text" name="identifier" autoComplete="username" value={identifier} onChange={(e: any) => setIdentifier(e.target.value)} required />
          </label>
        ) : (
          <>
            <label className="field">
              <span>{labels.email}</span>
              <input className="input" type="email" name="email" autoComplete="email" value={email} onChange={(e: any) => setEmail(e.target.value)} required />
            </label>
            <label className="field">
              <span>{labels.username}</span>
              <input className="input" type="text" name="username" autoComplete="username" value={username} onChange={(e: any) => setUsername(e.target.value)} />
            </label>
          </>
        )}
        <label className="field">
          <span>{labels.password}</span>
          <input className="input" type="password" name="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={pwd} onChange={(e: any) => setPwd(e.target.value)} required />
        </label>
        {mode === 'register' && (
          <label className="field">
            <span>{labels.repeat}</span>
            <input className="input" type="password" name="repeat" autoComplete="new-password" value={repeat} onChange={(e: any) => setRepeat(e.target.value)} required />
          </label>
        )}

        {turnstileSiteKey && clientId && (
          <div className="turnstile-wrap">
            <TurnstileWidget key={`${mode}-${String(turnstileKey)}`} siteKey={turnstileSiteKey} action={mode === 'login' ? 'login' : 'register'} cdata={clientId} onVerify={setTurnstileToken} />
          </div>
        )}

        {error && <p className="form-error" role="alert">{error}</p>}

        <button className="btn solid auth-submit" type="submit" disabled={pending}>
          {pending ? '…' : (mode === 'login' ? labels.signIn : labels.register)}
        </button>
      </form>

      <div className="auth-links">
        {mode === 'login' ? (
          <>
            <a className="link-muted" href={`/auth/forgot/?lang=${locale}`}>{labels.forgot}</a>
            <p className="muted">{labels.noAccount} <button type="button" className="link-accent" onClick={() => { setMode('register'); setError(''); setTurnstileToken(''); }}>{labels.goRegister}</button></p>
          </>
        ) : (
          <p className="muted">{labels.haveAccount} <button type="button" className="link-accent" onClick={() => { setMode('login'); setError(''); setTurnstileToken(''); }}>{labels.goSignIn}</button></p>
        )}
      </div>
    </div>
  );
}
