import { useEffect, useRef } from 'react';

interface TurnstileApi {
  render(container: HTMLElement, options: {
    sitekey: string;
    action?: string;
    cdata?: string;
    callback?: (token: string) => void;
    'expired-callback'?: () => void;
    'error-callback'?: () => void;
  }): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}
declare global { interface Window { turnstile?: TurnstileApi; } }

let loader: Promise<TurnstileApi> | null = null;
function loadTurnstile(): Promise<TurnstileApi> {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'));
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loader) return loader;
  loader = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-turnstile-script="true"]');
    const script = existing ?? document.createElement('script');
    const onLoad = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile unavailable')));
    const onError = () => reject(new Error('turnstile failed to load'));
    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });
    if (!existing) {
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true; script.defer = true; script.dataset.turnstileScript = 'true';
      document.head.appendChild(script);
    }
  }).catch((e) => { loader = null; throw e; });
  return loader;
}

export function TurnstileWidget({ siteKey, action, cdata, onVerify }: { siteKey: string; action: string; cdata: string; onVerify: (token: string) => void; }) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onVerify);
  cb.current = onVerify;
  useEffect(() => {
    let cancelled = false;
    let widgetId: string | null = null;
    cb.current('');
    void loadTurnstile().then((turnstile) => {
      if (cancelled || !ref.current) return;
      widgetId = turnstile.render(ref.current, {
        sitekey: siteKey,
        action,
        cdata,
        callback: (token) => cb.current(token),
        'expired-callback': () => { cb.current(''); if (widgetId) try { turnstile.reset(widgetId); } catch {} },
        'error-callback': () => { cb.current(''); },
      });
    }).catch(() => { if (!cancelled) cb.current(''); });
    return () => { cancelled = true; const t = window.turnstile; if (widgetId && t) try { t.remove(widgetId); } catch {} };
  }, [siteKey, action, cdata]);
  return <div ref={ref} className="turnstile-widget" />;
}
