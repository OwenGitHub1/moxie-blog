import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';

const publicApiUrl = (process.env.PUBLIC_API_URL ?? 'http://127.0.0.1:8788').replace(/\/$/, '');

export default defineConfig({
  site: process.env.SITE_URL ?? 'http://localhost:4321',
  output: 'server',
  adapter: cloudflare({ imageService: 'passthrough' }),
  integrations: [react()],
  vite: {
    define: {
      __PUBLIC_API_URL__: JSON.stringify(publicApiUrl),
    },
  },
});
