/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// BASE_PATH lets GitHub Pages serve the app from /<repo>/. Netlify/Vercel use "/".
const base = process.env.BASE_PATH || '/';

/**
 * Content Security Policy for the built site (GitHub Pages can't send headers, so it's a <meta> tag):
 * scripts only from the site itself (plus the one inline theme script, by hash), and network requests
 * only to the services the app uses. Left out of `npm run dev` so Vite's dev tooling keeps working.
 */
function contentSecurityPolicy(supabaseUrl: string): Plugin {
  const supabase = /^https:\/\/[^/]+/.exec(supabaseUrl.trim())?.[0];
  return {
    name: 'bagkeeper-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
        const connect = ["'self'", 'https://api.scryfall.com', 'https://json.edhrec.com', 'https://cubecobra.com'];
        if (supabase) connect.push(supabase, supabase.replace(/^https:/, 'wss:'));
        const policy = [
          "default-src 'self'",
          `script-src 'self' ${hashes.join(' ')}`,
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob: https://cards.scryfall.io https://svgs.scryfall.io https://c1.scryfall.com https://c2.scryfall.com",
          `connect-src ${connect.join(' ')}`,
          "font-src 'self' data:",
          "worker-src 'self'",
          "manifest-src 'self'",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join('; ');
        return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
      },
    },
  };
}

export default defineConfig(({ mode }) => ({
  base,
  plugins: [
    react(),
    contentSecurityPolicy(loadEnv(mode, process.cwd(), 'VITE_').VITE_SUPABASE_URL ?? ''),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Bagkeeper',
        short_name: 'Bagkeeper',
        description: 'Find any Magic card in your chaos-sorted team bags.',
        theme_color: '#16181c',
        background_color: '#16181c',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '.',
        scope: '.',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // Card images already viewed stay available offline.
            urlPattern: /^https:\/\/cards\.scryfall\.io\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'scryfall-images',
              expiration: { maxEntries: 4000, maxAgeSeconds: 60 * 60 * 24 * 180, purgeOnQuotaError: true },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: /^https:\/\/svgs\.scryfall\.io\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'scryfall-symbols',
              expiration: { maxEntries: 1000, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
}));
