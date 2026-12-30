import { defineConfig } from 'vitest/config';

// /api goes to the local API by default. Point it at a deployed stage with
//   PETALS_API=https://….execute-api.us-west-2.amazonaws.com npm run dev
const api = {
  target: process.env.PETALS_API ?? 'http://localhost:8787',
  changeOrigin: true,
  // Phone testing over plain http on the tailnet (Tailscale encrypts it end to end):
  // browsers drop Secure cookies on http, so strip that flag here. Real sites keep it.
  configure: (proxy: { on: (e: 'proxyRes', fn: (res: { headers: Record<string, unknown> }) => void) => void }) => {
    if (process.env.PETALS_INSECURE_COOKIES !== '1') return;
    proxy.on('proxyRes', (res) => {
      const c = res.headers['set-cookie'];
      if (Array.isArray(c)) res.headers['set-cookie'] = c.map((v: string) => v.replace(/;\s*Secure/i, ''));
    });
  },
};

// Allow Tailscale HTTPS names (<machine>.<tailnet>.ts.net) for phone testing.
const allowedHosts = ['.ts.net'];

export default defineConfig({
  server: {
    proxy: { '/api': api },
    allowedHosts,
  },
  preview: {
    proxy: { '/api': api },
    allowedHosts,
  },
  test: {
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
  },
});
