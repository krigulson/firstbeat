import { fileURLToPath, URL } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

const SERVER_TARGET = process.env.FIRSTBEAT_SERVER_URL ?? 'http://localhost:3001'

const proxy = {
  '/api': { target: SERVER_TARGET, changeOrigin: true },
  '/socket.io': { target: SERVER_TARGET, ws: true, changeOrigin: true },
}

export default defineConfig({
  plugins: [
    vue(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'FIRSTBEAT',
        short_name: 'FIRSTBEAT',
        description: 'Pick. Buzz. Win. — the social music guessing game',
        lang: 'et',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        theme_color: '#0B0814',
        background_color: '#0B0814',
        categories: ['games', 'music', 'entertainment'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: '/index.html',
        // Never serve the SPA shell for API / realtime endpoints.
        navigateFallbackDenylist: [/^\/api\//, /^\/socket\.io\//],
        cleanupOutdatedCaches: true,
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  define: {
    __INTLIFY_PROD_DEVTOOLS__: false,
  },
  server: {
    port: 5173,
    proxy,
  },
  preview: {
    port: 4173,
    proxy,
  },
  build: {
    // TV mode must run in smart-TV browsers: LG webOS 6 (2021) is Chromium 79. Newer syntax is
    // lowered for it; newer built-in APIs come from src/lib/polyfills.ts.
    target: ['chrome79', 'safari14', 'firefox78', 'edge88'],
    cssTarget: ['chrome79', 'safari14', 'firefox78', 'edge88'],
    sourcemap: true,
  },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.ts'],
    restoreMocks: true,
  },
})
