import { resolve } from 'node:path';

export interface Config {
  port: number;
  dbPath: string;
  corsOrigins: string[];
  authIssuer: string;
  authClientId: string;
  authJwksUrl: string;
}

export function loadConfig(): Config {
  const authIssuer = (process.env.AUTH_ISSUER ?? '').trim().replace(/\/$/, '');
  const jwksOverride = (process.env.AUTH_JWKS_URL ?? '').trim();
  const authJwksUrl = jwksOverride || (authIssuer ? `${authIssuer}/.well-known/jwks.json` : '');
  return {
    port: Number(process.env.PORT ?? 8788),
    dbPath: resolve(process.env.DB_PATH ?? './data/moxie.db'),
    corsOrigins: (process.env.CORS_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    authIssuer,
    authClientId: process.env.AUTH_CLIENT_ID ?? '',
    authJwksUrl,
  };
}
