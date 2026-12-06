import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  const resolvedSupabaseUrl =
    env.VITE_SUPABASE_URL ||
    env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    'https://sttwaijylxdyvsghlebj.supabase.co';
  const resolvedSupabaseAnonKey =
    env.VITE_SUPABASE_ANON_KEY ||
    env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN0dHdhaWp5bHhkeXZzZ2hsZWJqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM1MTAzMzQsImV4cCI6MjA5OTA4NjMzNH0.ht-yIaJMAnQMYiW3uprqnTHvZ6crutl1oHI3kxJlu9g';
  const resolvedVapidPublicKey =
    env.VITE_VAPID_PUBLIC_KEY ||
    process.env.VITE_VAPID_PUBLIC_KEY ||
    'BBwrDKTUxRwps9FidAF4R3U0SCfunPjfuk6PhMqBkRPpDCZDq2uXcUZ_KlCSE4hJOskOyB4vOMmMlFcI9naoybE';

  return {
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(resolvedSupabaseUrl),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(resolvedSupabaseAnonKey),
      'import.meta.env.VITE_VAPID_PUBLIC_KEY': JSON.stringify(resolvedVapidPublicKey),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'favicon.png',
          'icon.svg',
          'apple-touch-icon.png',
          'icons/icon-180x180.png',
          'icons/icon-192x192.png',
          'icons/icon-512x512.png',
          'icons/icon-maskable-192x192.png',
          'icons/icon-maskable-512x512.png',
        ],
        manifest: {
          id: '/',
          name: 'StockLite',
          short_name: 'StockLite',
          description: 'Facturation, caisse, stock et comptabilité pour votre entreprise',
          lang: 'fr',
          dir: 'ltr',
          theme_color: '#1d4ed8',
          background_color: '#f8fafc',
          display: 'standalone',
          display_override: ['standalone', 'minimal-ui'],
          orientation: 'any',
          scope: '/',
          start_url: '/',
          categories: ['business', 'finance', 'productivity'],
          prefer_related_applications: false,
          icons: [
            {src: '/icons/icon-72x72.png', sizes: '72x72', type: 'image/png', purpose: 'any'},
            {src: '/icons/icon-96x96.png', sizes: '96x96', type: 'image/png', purpose: 'any'},
            {src: '/icons/icon-128x128.png', sizes: '128x128', type: 'image/png', purpose: 'any'},
            {src: '/icons/icon-144x144.png', sizes: '144x144', type: 'image/png', purpose: 'any'},
            {src: '/icons/icon-152x152.png', sizes: '152x152', type: 'image/png', purpose: 'any'},
            {src: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any'},
            {src: '/icons/icon-384x384.png', sizes: '384x384', type: 'image/png', purpose: 'any'},
            {src: '/icons/icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any'},
            {src: '/icons/icon-maskable-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable'},
            {src: '/icons/icon-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable'},
          ],
          shortcuts: [
            {
              name: 'Caisse (POS)',
              short_name: 'Caisse',
              description: 'Ouvrir directement la caisse',
              url: '/?page=pos',
              icons: [{src: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png'}],
            },
            {
              name: 'Commandes',
              short_name: 'Commandes',
              description: 'Gérer et valider les commandes',
              url: '/?page=orders',
              icons: [{src: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png'}],
            },
            {
              name: 'Factures',
              short_name: 'Factures',
              description: 'Consulter et créer des factures',
              url: '/?page=invoices',
              icons: [{src: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png'}],
            },
            {
              name: 'Stock',
              short_name: 'Stock',
              description: 'Suivre les niveaux de stock',
              url: '/?page=stock',
              icons: [{src: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png'}],
            },
          ],
        },
        workbox: {
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          globPatterns: ['**/*.{js,css,html,png,svg,ico,woff2}'],
          maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/_redirects/, /^\/api\//],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: {maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365},
                cacheableResponse: {statuses: [0, 200]},
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365},
                cacheableResponse: {statuses: [0, 200]},
              },
            },
            {
              urlPattern: /^https:\/\/.*\.supabase\.co\/rest\/v1\//,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'supabase-api',
                networkTimeoutSeconds: 4,
                expiration: {maxEntries: 150, maxAgeSeconds: 60 * 60 * 24 * 7},
                cacheableResponse: {statuses: [0, 200]},
              },
            },
            {
              urlPattern: /^https:\/\/.*\.supabase\.co\/storage\/v1\//,
              handler: 'CacheFirst',
              options: {
                cacheName: 'supabase-storage',
                expiration: {maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 14},
                cacheableResponse: {statuses: [0, 200]},
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
          suppressWarnings: true,
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
