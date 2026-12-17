import { useEffect, useState } from 'react';

export default function VerifyEmail({ token, labels }: { token: string; labels: { verifying: string; verifyFailed: string; invalidLink: string; goSignIn: string; } }) {
  const [error, setError] = useState('');
  useEffect(() => {
    if (!token) { setError(labels.invalidLink); return; }
    fetch('/api/auth/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { setError(data.error_description || labels.verifyFailed); return; }
        window.location.href = data.redirectTo || '/app/';
      })
      .catch(() => setError(labels.verifyFailed));
  }, [token]);
  if (error) return (
    <div className="auth-pending">
      <p className="form-error" role="alert">{error}</p>
      <p style={{ marginTop: 16 }}><a className="btn solid" href="/auth/login/">{labels.goSignIn}</a></p>
    </div>
  );
  return <p className="muted" aria-live="polite">{labels.verifying}</p>;
}
