import { useState, useEffect } from 'react';
import { TurnstileWidget } from './Turnstile';

type Labels = { newPassword: string; repeat: string; resetTitle: string; missingReset: string; resetDone: string; errors: Record<string,string>; };

export default function ResetForm({ locale, token, labels }: { locale: string; token: string; labels: Labels }) {
  const [pwd, setPwd] = useState('');
  const [repeat, setRepeat] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileSiteKey, setTurnstileSiteKey] = useState('');
  const [turnstileRequired, setTurnstileRequired] = useState(false);
  const [clientId, setClientId] = useState('');

  useEffect(() => {
    fetch('/api/auth/config').then(r=>r.json()).then((cfg:any) => {
      const siteKey = cfg?.turnstile?.site_key || '';
      const enabled = Boolean(cfg?.turnstile?.enabled && siteKey);
      setTurnstileSiteKey(enabled ? siteKey : '');
      setTurnstileRequired(Boolean(cfg?.turnstile?.required && enabled));
      setClientId(typeof cfg?.client_id === 'string' ? cfg.client_id : '');
    }).catch(() => {});
  }, []);

  if (!token) return <p className="form-error" role="alert">{labels.missingReset}</p>;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    if (turnstileRequired && !turnstileToken) { setError(labels.errors.generic || 'Please complete verification.'); return; }
    setPending(true);
    try {
      const res = await fetch('/api/auth/reset', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ token, password: pwd, repeat, turnstile_token: turnstileToken || undefined }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(labels.errors[data.error] || data.error_description || labels.errors.generic); return; }
      window.location.href = `/auth/login/?lang=${encodeURIComponent(locale)}&reset=1`;
    } catch { setError(labels.errors.network || 'Network error.'); }
    finally { setPending(false); }
  }

  return (
    <form className="auth-form" onSubmit={submit}>
      <label className="field"><span>{labels.newPassword}</span><input className="input" type="password" value={pwd} onChange={(e:any)=>setPwd(e.target.value)} required autoComplete="new-password" /></label>
      <label className="field"><span>{labels.repeat}</span><input className="input" type="password" value={repeat} onChange={(e:any)=>setRepeat(e.target.value)} required autoComplete="new-password" /></label>
      {turnstileSiteKey && clientId && <div className="turnstile-wrap"><TurnstileWidget siteKey={turnstileSiteKey} action="reset" cdata={clientId} onVerify={setTurnstileToken} /></div>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn solid auth-submit" type="submit" disabled={pending}>{pending ? '…' : labels.resetTitle}</button>
    </form>
  );
}
