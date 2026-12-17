import type { APIContext } from 'astro';
import { env as runtimeEnv } from 'cloudflare:workers';
import { createAuthCore, isConfigured, safeReturn, type AuthEnvConfig, type AuthUser, type Session } from './auth-core';

export { isConfigured, safeReturn };
export type { AuthEnvConfig, AuthUser, Session };

function readValue(key: string): string {
  const buildValue = (import.meta.env as Record<string, unknown>)[key];
  if (import.meta.env.DEV && typeof buildValue === 'string' && buildValue) return buildValue;
  const runtimeValue = (runtimeEnv as Record<string, unknown> | undefined)?.[key];
  if (typeof runtimeValue === 'string' && runtimeValue) return runtimeValue;
  return import.meta.env.DEV && typeof buildValue === 'string' ? buildValue : '';
}

export function getAuthEnv(): AuthEnvConfig {
  const issuer = readValue('AUTH_ISSUER').replace(/\/$/, '');
  return {
    issuer,
    clientId: readValue('AUTH_CLIENT_ID'),
    clientSecret: readValue('AUTH_CLIENT_SECRET'),
    redirectUri: readValue('AUTH_REDIRECT_URI'),
    jwksUrl: readValue('AUTH_JWKS_URL') || (issuer ? `${issuer}/.well-known/jwks.json` : ''),
    apiOrigin: readValue('API_ORIGIN').replace(/\/$/, ''),
  };
}

function core() { return createAuthCore(getAuthEnv()); }

export function verifyAccessToken(token: string): Promise<AuthUser> { return core().verifyAccessToken(token); }
export function handleCallback(context: APIContext): Promise<Response> { return core().handleCallback(context); }
export function getSession(context: APIContext): Promise<Session | null> { return core().getSession(context); }
export function handleLogout(context: APIContext): Promise<Response> { return core().handleLogout(context); }
export function handlePasswordAuth(context: APIContext, action: 'login' | 'register'): Promise<Response> { return core().handlePasswordAuth(context, action); }
export function handleVerifyEmail(context: APIContext): Promise<Response> { return core().handleVerifyEmail(context); }
export function handleForgotPassword(context: APIContext): Promise<Response> { return core().handleForgotPassword(context); }
export function handleResetPassword(context: APIContext): Promise<Response> { return core().handleResetPassword(context); }
export function handleGoogleStart(context: APIContext): Promise<Response> { return core().handleGoogleStart(context); }
export function handleConfig(context: APIContext): Promise<Response> { return core().handleConfig(context); }
