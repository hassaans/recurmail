import { expect, type Page } from "@playwright/test";
import { test } from "../fixtures/auth";
import {
  dayChip,
  repeatSegment,
  signInForSchedules,
  WEEKDAY_NAMES,
} from "../fixtures/schedules-helpers";

/** A real pointer click at the centre of an element's box, like a user. */
/**
 * A real pointer click at the centre of the control, the way a user would do
 * it: scroll it to the middle of the viewport (clear of the sticky action bar
 * on small screens), then check that the control itself is the element under
 * the pointer before clicking. An overlay or a 1px input that swallows the
 * click fails here instead of silently hitting something else.
 */
async function clickCentre(page: Page, locator: ReturnType<Page["locator"]>) {
  await locator.evaluate((element) =>
    element.scrollIntoView({ block: "center", inline: "nearest" }),
  );
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  if (!box) throw new Error("element has no box");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const hit = await locator.evaluate(
    (element, point) => {
      const top = document.elementFromPoint(point.x, point.y);
      return top !== null && (top === element || element.contains(top));
    },
    { x, y },
  );
  expect(hit, `the control must be under the pointer at ${x},${y}`).toBe(true);
  await page.mouse.click(x, y);
}

test.beforeEach(async ({ context, request, scenario }) => {
  await signInForSchedules({ context, request, scenario });
});

for (const viewport of [
  { name: "desktop", width: 1280, height: 720 },
  { name: "375px", width: 375, height: 812 },
]) {
  test(`every custom control in the editor responds to a real pointer click (${viewport.name})`, async ({
    page,
  }) => {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    await page.goto("/schedules/new");
    // Repeat segments: a mouse click at the centre of the visible text.
    for (const label of ["Monthly", "Daily", "Custom", "Weekly"]) {
      await clickCentre(page, repeatSegment(page, label));
      await expect(page.getByRole("radio", { name: label })).toBeChecked();
    }
    // Day chips toggle on and off.
    for (const day of WEEKDAY_NAMES) {
      const checkbox = page.getByRole("checkbox", { name: day });
      const before = await checkbox.isChecked();
      await clickCentre(page, dayChip(page, day));
      await expect(checkbox).toBeChecked({ checked: !before });
      await clickCentre(page, dayChip(page, day));
      await expect(checkbox).toBeChecked({ checked: before });
    }
    await clickCentre(page, page.getByRole("button", { name: "Weekdays" }));
    await expect(page.getByRole("checkbox", { name: "Friday" })).toBeChecked();
    await expect(
      page.getByRole("checkbox", { name: "Saturday" }),
    ).not.toBeChecked();
    await clickCentre(page, page.getByRole("button", { name: "Every day" }));
    await expect(
      page.getByRole("checkbox", { name: "Saturday" }),
    ).toBeChecked();
    // Add Cc / Add Bcc reveal and focus their fields.
    await clickCentre(page, page.getByRole("button", { name: "Add Cc" }));
    await expect(page.getByRole("textbox", { name: "Cc" })).toBeFocused();
    await clickCentre(page, page.getByRole("button", { name: "Add Bcc" }));
    await expect(page.getByRole("textbox", { name: "Bcc" })).toBeFocused();
    // Toolbar buttons format the selected text.
    const message = page.getByRole("textbox", { name: "Message" });
    await message.fill("Bold me");
    await message.press("ControlOrMeta+a");
    await clickCentre(page, page.getByRole("button", { name: "Bold" }));
    await expect(page.getByRole("button", { name: "Bold" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(await message.innerHTML()).toMatch(/<(b|strong)>/);
    await clickCentre(page, page.getByRole("button", { name: "Italic" }));
    await expect(page.getByRole("button", { name: "Italic" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await clickCentre(
      page,
      page.getByRole("button", { name: "Bulleted list" }),
    );
    await expect(
      page.getByRole("button", { name: "Bulleted list" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(await message.innerHTML()).toMatch(/<ul>/);
    // Keyboard still works too.
    await page.getByRole("radio", { name: "Weekly" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("radio", { name: "Monthly" })).toBeChecked();
  });
}
