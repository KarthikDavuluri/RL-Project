import { defineConfig, devices } from '@playwright/test'

/** Real-browser multi-hop proof. It starts its own relay (see e2e-mesh/mesh-hop.spec.ts) and serves the existing `dist` build. */
export default defineConfig({
  testDir: 'e2e-mesh', timeout: 180_000, expect: { timeout: 30_000 }, fullyParallel: false, workers: 1, retries: 0, reporter: [['list']],
  use: { ignoreHTTPSErrors: true, serviceWorkers: 'allow', actionTimeout: 20_000, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] } } }],
})
