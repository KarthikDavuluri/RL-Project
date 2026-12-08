/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'node:path'

/** Content-Security-Policy. Google's hosts are added only when a Maps key is configured for the online map. */
function csp(google: boolean, osm: boolean) {
  const g = google ? ['*.googleapis.com', '*.gstatic.com', '*.google.com', '*.ggpht.com', '*.googleusercontent.com'].map((h) => ` https://${h}`).join('') : ''
  const fonts = google ? ' https://fonts.googleapis.com' : ''
  return `default-src 'self'; script-src 'self'${g}${google ? ' blob:' : ''}; style-src 'self' 'unsafe-inline'${fonts}; img-src 'self' data: blob:${osm ? ' https://tile.openstreetmap.org https://server.arcgisonline.com https://*.basemaps.cartocdn.com' : ''}${g}; font-src 'self'${google ? ' https://fonts.gstatic.com' : ''}; connect-src 'self'${g}${google ? ' data: blob:' : ''}; worker-src 'self'${google ? ' blob:' : ''}; ${google ? 'frame-src https://*.google.com; ' : ''}manifest-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'`
}

export default defineConfig(({ mode }) => ({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  plugins: [
    react(),
    {
      // Production builds ship a strict CSP: same-origin only, no inline/eval scripts, no remote connections or fonts. (Dev needs inline HMR scripts, so it is build-only.)
      name: 'rescuelink-csp', apply: 'build',
      transformIndexHtml: (html: string) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp(!!loadEnv(mode, __dirname).VITE_GOOGLE_MAPS_API_KEY, loadEnv(mode, __dirname).VITE_ONLINE_MAP !== 'false')}" />`),
    },
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['icons/*.svg', 'icons/*.png', 'map-data/*.json', 'survival-guide/*.json'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,json,geojson}'],
        navigateFallback: '/index.html',
        // these are answered by the relay itself and must not be swallowed by the offline app shell
        navigateFallbackDenylist: [/^\/setup/, /^\/relay\//, /^\/rootca\./, /^\/maps\//],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        // Local map tiles are cached in IndexedDB by the app, never fetched remotely.
        runtimeCaching: [],
      },
      manifest: {
        name: 'RescueLink',
        short_name: 'RescueLink',
        description: 'Offline Disaster Response and Emergency Communication Network',
        theme_color: '#0b0a0a',
        background_color: '#0b0a0a',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['tests/setup.ts'],
    env: { VITE_LOGIN: 'true', VITE_GOOGLE_MAPS_API_KEY: '', VITE_ONLINE_MAP: 'false' }, // the suite keeps covering the login flow while the shipped default is login-free
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
  },
}))
