import type { Context, MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { Config } from './config.js';

export interface AuthUser {
  userID: string;
  appID: string;
  username: string;
  email: string;
  name: string;
  picture: string;
}

export interface AuthEnv {
  Variables: { user: AuthUser };
}

function isAuthUser(value: unknown): value is AuthUser {
  if (!value || typeof value !== 'object') return false;
  const u = value as Record<string, unknown>;
  return (
    typeof u.userID === 'string' &&
    typeof u.appID === 'string' &&
    typeof u.username === 'string' &&
    typeof u.email === 'string' &&
    typeof u.name === 'string' &&
    typeof u.picture === 'string'
  );
}

export function createAuth(config: Config): { middleware: MiddlewareHandler<AuthEnv> } {
  const configured = Boolean(config.authIssuer && config.authClientId && config.authJwksUrl);
  const jwks = configured
    ? createRemoteJWKSet(new URL(config.authJwksUrl), { cacheMaxAge: 300_000, cooldownDuration: 30_000 })
    : null;

  const middleware: MiddlewareHandler<AuthEnv> = async (c: Context<AuthEnv>, next) => {
    if (!configured || !jwks) {
      throw new HTTPException(503, { message: 'Auth not configured (set AUTH_ISSUER/AUTH_CLIENT_ID)' });
    }
    const header = c.req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) throw new HTTPException(401, { message: 'Not signed in' });

    let payload;
    try {
      ({ payload } = await jwtVerify(token, jwks, {
        issuer: config.authIssuer,
        audience: config.authClientId,
      }));
    } catch {
      throw new HTTPException(401, { message: 'Session expired, please sign in again' });
    }
    if (payload.mode !== 'access' || payload.type !== 'user' || !isAuthUser(payload.properties)) {
      throw new HTTPException(401, { message: 'Invalid session' });
    }
    c.set('user', payload.properties);
    await next();
  };

  return { middleware };
}
