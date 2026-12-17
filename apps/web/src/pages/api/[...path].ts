import type { APIRoute } from 'astro';
import { getSession, getAuthEnv } from '../../server/auth';

export const ALL: APIRoute = async (context) => {
  const { request } = context;
  const url = new URL(request.url);
  const env = getAuthEnv();
  const apiOrigin = env.apiOrigin;
  if (!apiOrigin) {
    return new Response(JSON.stringify({ error: 'API_ORIGIN not configured' }), { status: 500, headers: { 'content-type': 'application/json' } });
  }
  const session = await getSession(context);
  const target = `${apiOrigin}${url.pathname}${url.search}`;

  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('cookie');
  headers.delete('content-length');
  if (session?.access) headers.set('authorization', `Bearer ${session.access}`);
  else headers.delete('authorization');

  const init: RequestInit & { duplex?: 'half' } = { method: request.method, headers, redirect: 'manual' };
  if (!['GET', 'HEAD'].includes(request.method)) {
    init.body = request.body;
    init.duplex = 'half';
  }
  try {
    const upstream = await fetch(target, init);
    const respHeaders = new Headers(upstream.headers);
    respHeaders.delete('set-cookie');
    return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: respHeaders });
  } catch (err) {
    console.error('[api-proxy] upstream error', err);
    return new Response(JSON.stringify({ error: 'Upstream unavailable' }), { status: 502, headers: { 'content-type': 'application/json' } });
  }
};
