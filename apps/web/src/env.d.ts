/// <reference path="../.astro/types.d.ts" />
/// <reference types="astro/client" />

declare const __PUBLIC_API_URL__: string;

type RuntimeEnv = Record<string, string | undefined>;
declare module 'cloudflare:workers' {
  export const env: RuntimeEnv;
}
