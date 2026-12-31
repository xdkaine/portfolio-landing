import { defineConfig, devices } from '@playwright/test';

// Only split the disposable dev suite. Auth, CMS fixtures, performance and
// screenshots run first on one worker. New spec files default to that group.
const splitDevSuite =
  process.env.CI === 'true' &&
  process.env.GITHUB_REPOSITORY === 'xdkaine/portfolio-landing' &&
  process.env.GITHUB_REF === 'refs/heads/dev' &&
  process.env.GITHUB_REF_NAME === 'dev' &&
  process.env.LOCAL_CI_KEY === 'portfolio' &&
  /^portfolio-ci-[0-9a-f]{32}$/.test(process.env.PORTFOLIO_CI_PROJECT ?? '') &&
  process.env.PLAYWRIGHT_TEST_BASE_URL === 'https://127.0.0.1:18089';

const publicPages = /[/\\]e2e[/\\](?:about-layout|accessibility|directional-motion|home-motion|homepage-seo|page-transitions|scroll-motion)\.spec\.ts$/;

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: splitDevSuite ? 2 : process.env.CI ? 1 : undefined,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: [
    ['list'],
    ['html'],
    [
      'monocart-coverage-reports',
      {
        name: 'V8 Coverage Report',
        outputDir: './coverage-reports',
        coverageFilter: (v8Mapping: { url: string }) => {
          if (v8Mapping.url.includes('node_modules')) {
            return false;
          }
          if (v8Mapping.url.includes('webpack')) {
            return false;
          }
          if (v8Mapping.url.includes('/.next/')) {
            return true;
          }
          if (v8Mapping.url.includes('src/')) {
            return true;
          }
          return false;
        },
      },
    ],
  ],
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    baseURL: process.env.PLAYWRIGHT_TEST_BASE_URL || 'http://localhost:80',
    // Only the guarded disposable TLS stack uses a self-signed certificate.
    ignoreHTTPSErrors: process.env.PLAYWRIGHT_TEST_BASE_URL === 'https://127.0.0.1:18089',

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      ...(splitDevSuite ? { workers: 1, testIgnore: publicPages } : {}),
    },
    ...(splitDevSuite ? [{
      name: 'public-pages',
      dependencies: ['chromium'],
      testMatch: publicPages,
      use: { ...devices['Desktop Chrome'] },
    }] : []),
    // We stick to Chromium for now if relying entirely on V8 Coverage,
    // as Firefox and Webkit do not emit native V8 coverage.
  ],
});
