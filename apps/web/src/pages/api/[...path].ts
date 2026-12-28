import type { APIRoute } from 'astro';
import { getSession, getAuthEnv } from '../../server/auth';

const SAFE_METHODS = new Set(['GET', 'HEAD']);

function isSameOriginWrite(request: Request, siteOrigin: string): boolean {
  const origin = request.headers.get('origin');
  if (origin) return origin === siteOrigin;
  // Browsers send Sec-Fetch-Site on fetch/XHR; reject cross-site writes.
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite) return fetchSite === 'same-origin';
  return true;
}

export const ALL: APIRoute = async (context) => {
  const { request } = context;
  const url = new URL(request.url);
  const env = getAuthEnv(context);
  const apiOrigin = env.apiOrigin;
  if (!apiOrigin) {
    return new Response(JSON.stringify({ error: 'API_ORIGIN not configured' }), { status: 500, headers: { 'content-type': 'application/json' } });
  }
  if (!SAFE_METHODS.has(request.method) && !isSameOriginWrite(request, url.origin)) {
    return new Response(JSON.stringify({ error: 'Cross-origin request rejected' }), {
      status: 403,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }
  const session = await getSession(context);
  const target = `${apiOrigin}${url.pathname}${url.search}`;

  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('cookie');
  headers.delete('content-length');
  headers.delete('origin');
  headers.delete('referer');
  if (session?.access) headers.set('authorization', `Bearer ${session.access}`);
  else headers.delete('authorization');

  const init: RequestInit & { duplex?: 'half' } = { method: request.method, headers, redirect: 'manual' };
  if (!SAFE_METHODS.has(request.method)) {
    init.body = request.body;
    init.duplex = 'half';
  }
  try {
    const upstream = await fetch(target, init);
    const respHeaders = new Headers(upstream.headers);
    respHeaders.delete('set-cookie');
    respHeaders.set('cache-control', 'no-store');
    respHeaders.set('x-content-type-options', 'nosniff');
    return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: respHeaders });
  } catch (err) {
    console.error('[api-proxy] upstream error', err);
    return new Response(JSON.stringify({ error: 'Upstream unavailable' }), { status: 502, headers: { 'content-type': 'application/json' } });
  }
};
