import { expect, test } from "@playwright/test";
import { installDismissedTransientUi, setStubMode } from "./test-support";

test.beforeEach(({ request }) => setStubMode(request, "seeded"));

test("mobile display switches toggle with touch and keyboard", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await installDismissedTransientUi(page);
  await page.goto("/");
  await page.getByRole("button", { name: "More", exact: true }).click();

  for (const name of ["High Contrast Mode", "Reduced Motion", "Constellation Background"]) {
    const control = page.getByRole("switch", { name, exact: true });
    const initial = await control.isChecked();
    await expect(control).toHaveAttribute("type", "checkbox");
    await control.tap();
    await expect(control).toBeChecked({ checked: !initial });
    await page.reload();
    await page.getByRole("button", { name: "More", exact: true }).click();
    await expect(control).toBeChecked({ checked: !initial });
    await control.press("Space");
    await expect(control).toBeChecked({ checked: initial });
  }
});
