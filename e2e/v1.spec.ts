import { test, expect } from '@playwright/test';

test('root and legacy project links render the current public site', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/v2$/);
  await expect(page.locator('main[data-portfolio-v2]')).toBeVisible();

  await page.goto('/v1/projects');
  await expect(page).toHaveURL(/\/v2\/projects$/);
  await expect(page.locator('main h1')).toHaveText('PROJECTS');
});
