import { test, expect } from '@playwright/test';

test.describe('Performance Metrics', () => {
  test('homepage should load and become interactive within acceptable thresholds', async ({ page }) => {
    await page.goto('/');

    await page.waitForLoadState('load');
    await page.waitForTimeout(500);

    const metrics = await page.evaluate(() => {
      const timing = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
      return {
        domInteractive: timing.domInteractive,
        loadEventEnd: timing.loadEventEnd,
      };
    });

    // Note: These thresholds are generous to account for CI/CD runner variability.
    expect(metrics.domInteractive).toBeLessThan(3000);
    
    expect(metrics.loadEventEnd).toBeLessThan(5000);
  });
});
