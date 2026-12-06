import { defineConfig, devices } from '@playwright/test'

/** E2E runs against the PRODUCTION build (service worker + strict CSP), the way a deployed device would run it. */
export default defineConfig({
  testDir: 'e2e', timeout: 90_000, expect: { timeout: 15_000 }, fullyParallel: false, workers: 1, retries: 0, reporter: [['list']],
  use: { baseURL: 'http://localhost:4173', trace: 'retain-on-failure', screenshot: 'only-on-failure', serviceWorkers: 'allow', actionTimeout: 20_000 },
  webServer: { command: 'VITE_LOGIN=true VITE_GOOGLE_MAPS_API_KEY= VITE_ONLINE_MAP=false npm run build && npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: !process.env.CI, timeout: 240_000 },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', testMatch: /compat\.spec\.ts/, use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', testMatch: /compat\.spec\.ts/, use: { ...devices['Desktop Safari'] } },
  ],
})
