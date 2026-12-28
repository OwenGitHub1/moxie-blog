import type { APIContext } from 'astro';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export const ACCESS_COOKIE = 'moxie_at';
export const REFRESH_COOKIE = 'moxie_rt';
const STATE_COOKIE = 'moxie_oauth_state';
const VERIFIER_COOKIE = 'moxie_oauth_verifier';
const RETURN_COOKIE = 'moxie_oauth_return';
const OAUTH_COOKIE_PATH = '/auth';
const OAUTH_COOKIE_MAX_AGE = 600;

export interface AuthUser {
  userID: string;
  appID: string;
  username: string;
  email: string;
  name: string;
  picture: string;
}

export interface AuthEnvConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  jwksUrl: string;
  apiOrigin: string;
}

export interface Session {
  user: AuthUser;
  access: string;
}

export interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

export type AuthAction = 'login' | 'register';

const MAX_BODY_BYTES = 16 * 1024;
const jwksCache = new Map<string, JWTVerifyGetKey>();

function base64UrlEncode(data: Uint8Array): string {
  let binary = '';
  data.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomToken(bytes = 32): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

async function createPkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomToken(32);
  return { verifier, challenge: await pkceChallenge(verifier) };
}

export function isConfigured(env: AuthEnvConfig): boolean {
  return Boolean(env.issuer && env.clientId && env.jwksUrl && env.apiOrigin);
}

export function safeReturn(value: string | null | undefined, fallback = '/app/'): string {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return fallback;
  return trimmed;
}

function resolveRedirectUri(context: APIContext, env: AuthEnvConfig): string {
  return env.redirectUri || `${context.url.origin}/auth/callback`;
}

function siteOrigin(context: APIContext, env: AuthEnvConfig): string {
  return new URL(resolveRedirectUri(context, env)).origin;
}

function jsonResponse(status: number, body: Record<string, unknown>, headers?: HeadersInit): Response {
  const h = new Headers(headers);
  h.set('content-type', 'application/json; charset=utf-8');
  h.set('cache-control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers: h });
}

function authUnavailable(description = 'Sign-in service is temporarily unavailable. Please try again.'): Response {
  return jsonResponse(503, { error: 'auth_unavailable', error_description: description });
}

function cookieOptions(context: APIContext, path: string, maxAge: number) {
  return { httpOnly: true, secure: context.url.protocol === 'https:', sameSite: 'lax' as const, path, maxAge };
}

function parseUser(value: unknown): AuthUser | null {
  if (!value || typeof value !== 'object') return null;
  const u = value as Record<string, unknown>;
  const fields = ['userID', 'appID', 'username', 'email', 'name', 'picture'] as const;
  if (!fields.every((f) => typeof u[f] === 'string')) return null;
  return {
    userID: u.userID as string,
    appID: u.appID as string,
    username: u.username as string,
    email: u.email as string,
    name: u.name as string,
    picture: u.picture as string,
  };
}

function getJwks(url: string) {
  const cached = jwksCache.get(url);
  if (cached) return cached;
  const jwks = createRemoteJWKSet(new URL(url), { cacheMaxAge: 300_000, cooldownDuration: 30_000 });
  jwksCache.set(url, jwks);
  return jwks;
}

function clearOauthCookies(context: APIContext): void {
  for (const name of [STATE_COOKIE, VERIFIER_COOKIE, RETURN_COOKIE]) {
    context.cookies.delete(name, { path: OAUTH_COOKIE_PATH });
  }
}

function clearSessionCookies(context: APIContext): void {
  context.cookies.delete(ACCESS_COOKIE, { path: '/' });
  context.cookies.delete(REFRESH_COOKIE, { path: '/' });
}

function saveTokens(context: APIContext, tokens: TokenResponse): void {
  context.cookies.set(ACCESS_COOKIE, tokens.access_token, cookieOptions(context, '/', tokens.expires_in ?? 3600));
  if (tokens.refresh_token) {
    context.cookies.set(REFRESH_COOKIE, tokens.refresh_token, cookieOptions(context, '/', 30 * 24 * 3600));
  }
}

async function readJsonBody(source: Response): Promise<Record<string, unknown> | null> {
  try {
    const payload: unknown = await source.json();
    return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function upstreamAuthError(status: number, payload: Record<string, unknown> | null): Response {
  const error = typeof payload?.error === 'string' && payload.error ? payload.error : 'upstream_error';
  const description =
    typeof payload?.error_description === 'string' && payload.error_description
      ? payload.error_description
      : `Sign-in service returned an error (HTTP ${status}).`;
  if ((status === 401 && error === 'invalid_client') || status >= 500) {
    return authUnavailable(status === 401 ? 'Sign-in is not configured correctly (invalid client credentials).' : 'Sign-in service is temporarily unavailable.');
  }
  return jsonResponse(status, { error, error_description: description });
}

function invalidRequest(status: number, error: string, description: string): Response {
  return jsonResponse(status, { error, error_description: description });
}

function clientIp(context: APIContext): string | undefined {
  const forwarded = context.request.headers.get('cf-connecting-ip')?.trim();
  if (forwarded) return forwarded;
  const xff = context.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (xff) return xff;
  try { return context.clientAddress || undefined; } catch { return undefined; }
}

function turnstileTokenFrom(body: Record<string, unknown>, request: Request): string {
  if (typeof body.turnstile_token === 'string' && body.turnstile_token) return body.turnstile_token;
  return request.headers.get('x-turnstile-token')?.trim() ?? '';
}

function upstreamHeaders(env: AuthEnvConfig, context: APIContext, turnstileToken?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    authorization: `Basic ${btoa(`${env.clientId}:${env.clientSecret}`)}`,
  };
  const ip = clientIp(context);
  if (ip) headers['x-client-ip'] = ip;
  if (turnstileToken) headers['x-turnstile-token'] = turnstileToken;
  return headers;
}

async function readEventBody(context: APIContext): Promise<Record<string, unknown> | Response> {
  const contentType = context.request.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.startsWith('application/json')) {
    return invalidRequest(415, 'invalid_request', 'Request must be application/json.');
  }
  let raw: string;
  try { raw = await context.request.text(); } catch { return invalidRequest(400, 'invalid_request', 'Could not read request body.'); }
  if (raw.length > MAX_BODY_BYTES) return invalidRequest(413, 'invalid_request', 'Request body too large.');
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return invalidRequest(400, 'invalid_request', 'Invalid JSON.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return invalidRequest(400, 'invalid_request', 'Invalid request body.');
  return parsed as Record<string, unknown>;
}

export function createAuthCore(env: AuthEnvConfig) {
  async function verifyAccessToken(token: string): Promise<AuthUser> {
    const { payload } = await jwtVerify(token, getJwks(env.jwksUrl), { issuer: env.issuer, audience: env.clientId });
    if (payload.mode !== 'access' || payload.type !== 'user') throw new Error('invalid token kind');
    const user = parseUser(payload.properties);
    if (!user) throw new Error('invalid token subject');
    // No admin allowlist: any authenticated login-service user owns their own journal.
    return user;
  }

  async function requestTokenExchange(code: string, verifier: string, redirectUri: string): Promise<{
    tokens?: TokenResponse; status: number; payload: Record<string, unknown> | null; networkError?: boolean;
  }> {
    let response: Response;
    try {
      response = await fetch(`${env.issuer}/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: env.clientId, code_verifier: verifier }),
      });
    } catch (error) {
      console.error('[auth] token exchange request failed', error);
      return { status: 502, payload: null, networkError: true };
    }
    const payload = await readJsonBody(response);
    if (!response.ok) return { status: response.status, payload };
    const accessToken = payload?.access_token;
    if (typeof accessToken !== 'string' || !accessToken) return { status: 502, payload: null };
    return {
      status: response.status,
      payload,
      tokens: {
        access_token: accessToken,
        refresh_token: typeof payload?.refresh_token === 'string' ? payload.refresh_token : undefined,
        expires_in: typeof payload?.expires_in === 'number' ? payload.expires_in : undefined,
      },
    };
  }

  // Dedupe concurrent refreshes for the same token: refresh tokens rotate, so two
  // parallel requests using the same token would make the second one fail and
  // clear the session.
  const inFlightRefresh = new Map<string, Promise<TokenResponse>>();

  async function refreshTokens(refreshToken: string): Promise<TokenResponse> {
    const pending = inFlightRefresh.get(refreshToken);
    if (pending) return pending;
    const request = (async () => {
      const response = await fetch(`${env.issuer}/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: env.clientId,
        }),
      });
      if (!response.ok) throw new Error(`refresh failed: ${response.status}`);
      return (await response.json()) as TokenResponse;
    })();
    inFlightRefresh.set(refreshToken, request);
    try {
      return await request;
    } finally {
      inFlightRefresh.delete(refreshToken);
    }
  }

  async function establishSession(context: APIContext, code: string, verifier: string, redirectUri: string): Promise<{ user: AuthUser; tokens: TokenResponse } | Response> {
    const exchange = await requestTokenExchange(code, verifier, redirectUri);
    if (exchange.networkError) return authUnavailable();
    if (!exchange.tokens) {
      if (exchange.payload && exchange.status < 500) return upstreamAuthError(exchange.status, exchange.payload);
      return authUnavailable();
    }
    let user: AuthUser;
    try {
      user = await verifyAccessToken(exchange.tokens.access_token);
    } catch (error) {
      console.error('[auth] verify access token failed', error);
      return jsonResponse(401, { error: 'invalid_token', error_description: 'Sign-in token was invalid. Please try again.' });
    }
    saveTokens(context, exchange.tokens);
    return { user, tokens: exchange.tokens };
  }

  async function handleCallback(context: APIContext): Promise<Response> {
    const state = context.url.searchParams.get('state') ?? '';
    const savedState = context.cookies.get(STATE_COOKIE)?.value ?? '';
    const verifier = context.cookies.get(VERIFIER_COOKIE)?.value ?? '';
    const code = context.url.searchParams.get('code') ?? '';
    const returnTo = safeReturn(context.cookies.get(RETURN_COOKIE)?.value ?? null);
    if (!isConfigured(env) || !state || state !== savedState || !verifier || !code) {
      clearOauthCookies(context);
      return context.redirect('/auth/login/?error=auth');
    }
    clearOauthCookies(context);
    const redirectUri = resolveRedirectUri(context, env);
    try {
      const session = await establishSession(context, code, verifier, redirectUri);
      if (session instanceof Response) {
        clearSessionCookies(context);
        return context.redirect('/auth/login/?error=auth');
      }
      return context.redirect(returnTo);
    } catch (error) {
      console.error('[auth] callback failed', error);
      clearSessionCookies(context);
      return context.redirect('/auth/login/?error=auth');
    }
  }

  async function getSession(context: APIContext): Promise<Session | null> {
    if (!isConfigured(env)) return null;
    const access = context.cookies.get(ACCESS_COOKIE)?.value ?? '';
    if (access) {
      try { return { user: await verifyAccessToken(access), access }; } catch { /* try refresh */ }
    }
    const refresh = context.cookies.get(REFRESH_COOKIE)?.value ?? '';
    if (!refresh) return null;
    try {
      const tokens = await refreshTokens(refresh);
      const user = await verifyAccessToken(tokens.access_token);
      saveTokens(context, tokens);
      return { user, access: tokens.access_token };
    } catch {
      clearSessionCookies(context);
      return null;
    }
  }

  async function handleLogout(context: APIContext): Promise<Response> {
    clearOauthCookies(context);
    clearSessionCookies(context);
    return jsonResponse(200, { ok: true });
  }

  async function handlePasswordAuth(context: APIContext, action: AuthAction): Promise<Response> {
    if (context.request.method !== 'POST') {
      return jsonResponse(405, { error: 'method_not_allowed', error_description: 'POST only.' }, { allow: 'POST' });
    }
    if (!env.issuer || !env.clientId || !env.clientSecret || !env.jwksUrl) {
      return authUnavailable('Sign-in is not configured (missing AUTH_* env).');
    }
    const body = await readEventBody(context);
    if (body instanceof Response) return body;
    const password = typeof body.password === 'string' ? body.password : '';
    const turnstileToken = turnstileTokenFrom(body, context.request);
    if (action === 'login') {
      const identifier = typeof body.identifier === 'string' ? body.identifier : typeof body.username === 'string' ? body.username : '';
      if (!identifier.trim() || !password) return invalidRequest(400, 'invalid_request', 'Please enter your username/email and password.');
    } else {
      const email = typeof body.email === 'string' ? body.email.trim() : '';
      if (!email || !password) return invalidRequest(400, 'invalid_request', 'Please enter your email and password.');
    }

    const redirectUri = resolveRedirectUri(context, env);
    const pkce = await createPkce();
    const headers = upstreamHeaders(env, context, turnstileToken);
    let upstreamBody: Record<string, unknown>;
    if (action === 'login') {
      const identifier = typeof body.identifier === 'string' ? body.identifier : typeof body.username === 'string' ? body.username : '';
      upstreamBody = { identifier: identifier.trim(), password, ...(turnstileToken ? { turnstile_token: turnstileToken } : {}), redirect_uri: redirectUri, code_challenge: pkce.challenge, code_challenge_method: 'S256' };
    } else {
      const email = typeof body.email === 'string' ? body.email.trim() : '';
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const repeat = typeof body.repeat === 'string' ? body.repeat : undefined;
      const origin = siteOrigin(context, env);
      upstreamBody = { email, ...(username ? { username } : {}), password, ...(repeat !== undefined ? { repeat } : {}), ...(turnstileToken ? { turnstile_token: turnstileToken } : {}), redirect_uri: redirectUri, code_challenge: pkce.challenge, code_challenge_method: 'S256', verify_url: `${origin}/auth/verify`, login_url: `${origin}/auth/login` };
    }

    let grant: Response;
    try {
      grant = await fetch(`${env.issuer}/api/${action}`, { method: 'POST', headers, body: JSON.stringify(upstreamBody) });
    } catch (error) {
      console.error('[auth] headless grant request failed', error);
      return authUnavailable();
    }
    const grantPayload = await readJsonBody(grant);
    if (!grant.ok) return upstreamAuthError(grant.status, grantPayload);
    if (action === 'register' && grantPayload?.status === 'pending_verification') {
      const expires = typeof grantPayload.expires_in === 'number' ? grantPayload.expires_in : 1800;
      return jsonResponse(202, { status: 'pending_verification', expires_in: expires });
    }
    const code = typeof grantPayload?.code === 'string' ? grantPayload.code : '';
    if (!code) { console.error('[auth] headless grant response missing code', grant.status); return authUnavailable(); }
    const session = await establishSession(context, code, pkce.verifier, redirectUri);
    if (session instanceof Response) return session;
    const returnTo = safeReturn(typeof body.returnTo === 'string' ? body.returnTo : typeof body.next === 'string' ? body.next : null);
    return jsonResponse(200, { ok: true, user: session.user, redirectTo: returnTo });
  }

  async function handleVerifyEmail(context: APIContext): Promise<Response> {
    if (context.request.method !== 'POST') return jsonResponse(405, { error: 'method_not_allowed', error_description: 'POST only.' }, { allow: 'POST' });
    if (!isConfigured(env) || !env.clientSecret) return authUnavailable('Sign-in is not configured.');
    const body = await readEventBody(context);
    if (body instanceof Response) return body;
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (!token) return invalidRequest(400, 'invalid_token', 'Verification link is invalid or expired.');
    const redirectUri = resolveRedirectUri(context, env);
    const pkce = await createPkce();
    let upstream: Response;
    try {
      upstream = await fetch(`${env.issuer}/api/verify-email`, { method: 'POST', headers: upstreamHeaders(env, context), body: JSON.stringify({ token, redirect_uri: redirectUri, code_challenge: pkce.challenge, code_challenge_method: 'S256' }) });
    } catch (error) {
      console.error('[auth] verify email request failed', error);
      return authUnavailable();
    }
    const payload = await readJsonBody(upstream);
    if (!upstream.ok) return upstreamAuthError(upstream.status, payload);
    const code = typeof payload?.code === 'string' ? payload.code : '';
    if (!code) return authUnavailable();
    const session = await establishSession(context, code, pkce.verifier, redirectUri);
    if (session instanceof Response) return session;
    const returnTo = safeReturn(typeof body.returnTo === 'string' ? body.returnTo : typeof body.next === 'string' ? body.next : null);
    return jsonResponse(200, { ok: true, user: session.user, redirectTo: returnTo });
  }

  async function handleForgotPassword(context: APIContext): Promise<Response> {
    if (context.request.method !== 'POST') return jsonResponse(405, { error: 'method_not_allowed', error_description: 'POST only.' }, { allow: 'POST' });
    if (!isConfigured(env) || !env.clientSecret) return authUnavailable('Sign-in is not configured.');
    const body = await readEventBody(context);
    if (body instanceof Response) return body;
    if (typeof body.email !== 'string' || !body.email.trim()) return invalidRequest(400, 'invalid_request', 'Please enter your email.');
    const email = body.email.trim();
    const turnstileToken = turnstileTokenFrom(body, context.request);
    const origin = siteOrigin(context, env);
    let upstream: Response;
    try {
      upstream = await fetch(`${env.issuer}/api/forgot-password`, { method: 'POST', headers: upstreamHeaders(env, context, turnstileToken), body: JSON.stringify({ email, ...(turnstileToken ? { turnstile_token: turnstileToken } : {}), reset_url: `${origin}/auth/reset` }) });
    } catch (error) {
      console.error('[auth] forgot password request failed', error);
      return authUnavailable();
    }
    const payload = await readJsonBody(upstream);
    if (!upstream.ok) return upstreamAuthError(upstream.status, payload);
    return jsonResponse(200, { status: 'sent' });
  }

  async function handleResetPassword(context: APIContext): Promise<Response> {
    if (context.request.method !== 'POST') return jsonResponse(405, { error: 'method_not_allowed', error_description: 'POST only.' }, { allow: 'POST' });
    if (!isConfigured(env) || !env.clientSecret) return authUnavailable('Sign-in is not configured.');
    const body = await readEventBody(context);
    if (body instanceof Response) return body;
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (!token) return invalidRequest(400, 'invalid_token', 'Reset link is invalid or expired.');
    if (typeof body.password !== 'string') return invalidRequest(400, 'invalid_request', 'Password is required.');
    const password = body.password;
    const repeat = typeof body.repeat === 'string' ? body.repeat : undefined;
    const turnstileToken = turnstileTokenFrom(body, context.request);
    let upstream: Response;
    try {
      upstream = await fetch(`${env.issuer}/api/reset-password`, { method: 'POST', headers: upstreamHeaders(env, context, turnstileToken), body: JSON.stringify({ token, password, ...(repeat !== undefined ? { repeat } : {}), ...(turnstileToken ? { turnstile_token: turnstileToken } : {}) }) });
    } catch (error) {
      console.error('[auth] reset password request failed', error);
      return authUnavailable();
    }
    const payload = await readJsonBody(upstream);
    if (!upstream.ok) return upstreamAuthError(upstream.status, payload);
    clearSessionCookies(context);
    return jsonResponse(200, { status: 'reset' });
  }

  async function handleGoogleStart(context: APIContext): Promise<Response> {
    if (context.request.method !== 'GET') return jsonResponse(405, { error: 'method_not_allowed', error_description: 'GET only.' }, { allow: 'GET' });
    if (!env.issuer || !env.clientId) return authUnavailable('Sign-in is not configured.');
    const returnTo = safeReturn(context.url.searchParams.get('returnTo') ?? context.url.searchParams.get('next'), '/app/');
    const state = randomToken(32);
    const pkce = await createPkce();
    const maxAge = OAUTH_COOKIE_MAX_AGE;
    context.cookies.set(STATE_COOKIE, state, cookieOptions(context, OAUTH_COOKIE_PATH, maxAge));
    context.cookies.set(VERIFIER_COOKIE, pkce.verifier, cookieOptions(context, OAUTH_COOKIE_PATH, maxAge));
    context.cookies.set(RETURN_COOKIE, returnTo, cookieOptions(context, OAUTH_COOKIE_PATH, maxAge));
    const authorize = new URL(`${env.issuer}/authorize`);
    authorize.searchParams.set('client_id', env.clientId);
    authorize.searchParams.set('redirect_uri', resolveRedirectUri(context, env));
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set('state', state);
    authorize.searchParams.set('code_challenge', pkce.challenge);
    authorize.searchParams.set('code_challenge_method', 'S256');
    authorize.searchParams.set('provider', 'google');
    return context.redirect(authorize.toString());
  }

  async function handleConfig(context: APIContext): Promise<Response> {
    if (context.request.method !== 'GET') return jsonResponse(405, { error: 'method_not_allowed', error_description: 'GET only.' }, { allow: 'GET' });
    if (!env.issuer || !env.clientId) return authUnavailable('Sign-in is not configured.');
    let upstream: Response;
    try {
      upstream = await fetch(`${env.issuer}/api/config?client_id=${encodeURIComponent(env.clientId)}`);
    } catch (error) {
      console.error('[auth] config request failed', error);
      return authUnavailable();
    }
    const payload = await readJsonBody(upstream);
    if (!upstream.ok) {
      if (upstream.status === 404) return jsonResponse(404, payload ?? { error: 'invalid_client', error_description: 'Unknown application.' });
      return upstreamAuthError(upstream.status, payload);
    }
    if (!payload) return authUnavailable();
    return jsonResponse(200, payload);
  }

  return { verifyAccessToken, handleCallback, getSession, handleLogout, handlePasswordAuth, handleVerifyEmail, handleForgotPassword, handleResetPassword, handleGoogleStart, handleConfig };
}
