import { useState, useEffect } from 'react';
import { TurnstileWidget } from './Turnstile';

type Labels = { email: string; sendReset: string; sentTitle: string; sentNote: string; backHome: string; errors: Record<string,string>; };

export default function ForgotForm({ labels }: { locale: string; labels: Labels }) {
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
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

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    if (turnstileRequired && !turnstileToken) { setError(labels.errors.generic || 'Please complete verification.'); return; }
    setPending(true);
    try {
      const res = await fetch('/api/auth/forgot', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ email, turnstile_token: turnstileToken || undefined }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(labels.errors[data.error] || data.error_description || labels.errors.generic); return; }
      setSent(true);
    } catch { setError(labels.errors.network || 'Network error.'); }
    finally { setPending(false); }
  }

  if (sent) return (
    <div className="auth-pending">
      <h2>{labels.sentTitle}</h2>
      <p className="muted">{labels.sentNote}</p>
    </div>
  );

  return (
    <form className="auth-form" onSubmit={submit}>
      <label className="field">
        <span>{labels.email}</span>
        <input className="input" type="email" value={email} onChange={(e:any)=>setEmail(e.target.value)} required autoComplete="email" />
      </label>
      {turnstileSiteKey && clientId && <div className="turnstile-wrap"><TurnstileWidget siteKey={turnstileSiteKey} action="forgot" cdata={clientId} onVerify={setTurnstileToken} /></div>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn solid auth-submit" type="submit" disabled={pending}>{pending ? '…' : labels.sendReset}</button>
    </form>
  );
}
