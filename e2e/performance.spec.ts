import { test, expect } from '@playwright/test';

test.describe('Performance Metrics', () => {
  test('homepage should load and become interactive within acceptable thresholds', async ({ page }) => {
    await page.goto('/');

    // The load event can fire before its end timestamp is recorded.
    await page.waitForFunction(() =>
      (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.loadEventEnd > 0
    );

    const metrics = await page.evaluate(() => {
      const timing = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
      return {
        domInteractive: timing.domInteractive,
        loadEventEnd: timing.loadEventEnd,
      };
    });

    expect(metrics.domInteractive).toBeGreaterThan(0);
    expect(metrics.domInteractive).toBeLessThan(3000);
    expect(metrics.loadEventEnd).toBeLessThan(5000);
  });
});
