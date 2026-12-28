import type { APIContext } from 'astro';
import { createAuthCore, isConfigured, safeReturn, type AuthEnvConfig, type AuthUser, type Session } from './auth-core';

export { isConfigured, safeReturn };
export type { AuthEnvConfig, AuthUser, Session };

type EnvRecord = Record<string, unknown>;

/**
 * Read runtime bindings without importing `cloudflare:workers` at module top level
 * (that virtual module only resolves inside workerd, so a static import breaks
 * `astro dev` / preview / tooling that loads this module on Node).
 * The Cloudflare adapter exposes vars and secrets on `locals.runtime.env` in both
 * dev (platformProxy, reads .dev.vars + wrangler vars) and production.
 */
function runtimeEnv(context?: APIContext): EnvRecord {
  const locals = context?.locals as { runtime?: { env?: EnvRecord } } | undefined;
  return locals?.runtime?.env ?? {};
}

function readValue(context: APIContext | undefined, key: string): string {
  const runtime = runtimeEnv(context)[key];
  if (typeof runtime === 'string' && runtime) return runtime;
  const buildValue = (import.meta.env as EnvRecord)[key];
  if (typeof buildValue === 'string' && buildValue) return buildValue;
  const proc = (globalThis as { process?: { env?: EnvRecord } }).process;
  const procValue = proc?.env?.[key];
  if (typeof procValue === 'string' && procValue) return procValue;
  return '';
}

export function getAuthEnv(context?: APIContext): AuthEnvConfig {
  const issuer = readValue(context, 'AUTH_ISSUER').replace(/\/$/, '');
  return {
    issuer,
    clientId: readValue(context, 'AUTH_CLIENT_ID'),
    clientSecret: readValue(context, 'AUTH_CLIENT_SECRET'),
    redirectUri: readValue(context, 'AUTH_REDIRECT_URI'),
    jwksUrl: readValue(context, 'AUTH_JWKS_URL') || (issuer ? `${issuer}/.well-known/jwks.json` : ''),
    apiOrigin: readValue(context, 'API_ORIGIN').replace(/\/$/, ''),
  };
}

function core(context?: APIContext) { return createAuthCore(getAuthEnv(context)); }

export function verifyAccessToken(token: string, context?: APIContext): Promise<AuthUser> { return core(context).verifyAccessToken(token); }
export function handleCallback(context: APIContext): Promise<Response> { return core(context).handleCallback(context); }
export function getSession(context: APIContext): Promise<Session | null> { return core(context).getSession(context); }
export function handleLogout(context: APIContext): Promise<Response> { return core(context).handleLogout(context); }
export function handlePasswordAuth(context: APIContext, action: 'login' | 'register'): Promise<Response> { return core(context).handlePasswordAuth(context, action); }
export function handleVerifyEmail(context: APIContext): Promise<Response> { return core(context).handleVerifyEmail(context); }
export function handleForgotPassword(context: APIContext): Promise<Response> { return core(context).handleForgotPassword(context); }
export function handleResetPassword(context: APIContext): Promise<Response> { return core(context).handleResetPassword(context); }
export function handleGoogleStart(context: APIContext): Promise<Response> { return core(context).handleGoogleStart(context); }
export function handleConfig(context: APIContext): Promise<Response> { return core(context).handleConfig(context); }
