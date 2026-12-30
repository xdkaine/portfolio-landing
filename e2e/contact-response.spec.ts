import { test, expect } from "@playwright/test";

test.use({ reducedMotion: "reduce" });

for (const [version, hours, expected] of [
  ["v1", "48", "48 hours"],
  ["v2", "48", "48 hours"],
  ["v2", "1", "1 hour"],
]) {
  test(`${version} contact confirmation matches the advertised ${expected}`, async ({ page }) => {
    await page.route("**/v1/api/settings", route =>
      route.fulfill({ json: { responseTimeHours: hours } }));
    await page.route("**/v1/api/turnstile", route =>
      route.fulfill({ json: { required: false, siteKey: "" } }));
    await page.route("**/v1/api/contact", route =>
      route.fulfill({ status: 201, json: { success: true } }));
    await page.goto("/" + version + "/contact");
    await expect(page.getByText("RESPONSE TIME: ~" + hours + "H")).toBeVisible();
    await page.locator("#name").fill("Example");
    await page.locator("#email").fill("example@example.invalid");
    await page.locator("#message").fill("Testing the contact confirmation.");
    const consent = page.getByRole("checkbox", { name: /I consent/i });
    await consent.press("Space");
    await expect(consent).toBeChecked();
    await page.getByRole("button", { name: /TRANSMIT MESSAGE/ }).click();
    await expect(page.getByText("within " + expected + ".")).toBeVisible();
  });
}
