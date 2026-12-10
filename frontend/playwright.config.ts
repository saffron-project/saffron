import { defineConfig, devices } from '@playwright/test';

const headedWebkit = process.env.SAFFRON_HEADED_WEBKIT === '1';
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  outputDir: '/tmp/saffron-playwright-results',
  workers: 1,
  ignoreSnapshots: process.platform !== 'darwin',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    viewport: { width: 1440, height: 960 },
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 960 },
        launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] },
      },
    },
    {
      name: 'webkit',
      use: {
        ...devices['Desktop Safari'],
        viewport: { width: 1440, height: 960 },
        headless: !headedWebkit,
      },
    },
  ],
  webServer: {
    command: 'vite --host 127.0.0.1',
    env: { VITE_BACKEND: 'memory' },
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: false,
  },
});
