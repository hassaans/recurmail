import { expect } from "@playwright/test";
import { test } from "../fixtures/auth";
import { signInForSchedules } from "../fixtures/schedules-helpers";

test.beforeEach(async ({ context, request, scenario }) => {
  await signInForSchedules({ context, request, scenario });
});

test("leaving the editor with unsaved edits asks first, and saving clears the guard", async ({
  page,
}) => {
  await page.goto("/schedules/new");
  const dialogs: string[] = [];
  // Untouched form: Cancel leaves without asking.
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(dialogs).toEqual([]);

  await page.goto("/schedules/new");
  await page.getByLabel("Subject").click();
  await page.getByLabel("Subject").fill("Draft subject");
  page.once("dialog", (dialog) => {
    dialogs.push(`${dialog.type()}: ${dialog.message()}`);
    void dialog.dismiss();
  });
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Schedules" })
    .click();
  // Dismissing the confirm keeps the editor open with the draft in place.
  await expect(page.getByLabel("Subject")).toHaveValue("Draft subject");
  await expect(page).toHaveURL(/\/schedules\/new$/);
  expect(dialogs).toEqual([
    "confirm: Leave without saving? The changes to this schedule will be lost.",
  ]);

  // Browser back goes through beforeunload.
  page.once("dialog", (dialog) => {
    dialogs.push(dialog.type());
    void dialog.accept();
  });
  await page.goBack();
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(dialogs).toHaveLength(2);
  expect(dialogs[1]).toBe("beforeunload");

  // Accepting the confirm leaves.
  await page.goto("/schedules/new");
  await page.getByLabel("Subject").click();
  await page.getByLabel("Subject").fill("Draft subject");
  page.once("dialog", (dialog) => {
    dialogs.push(dialog.type());
    void dialog.accept();
  });
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(dialogs).toHaveLength(3);

  // Saving navigates away without asking.
  await page.goto("/schedules/new");
  await page.getByRole("textbox", { name: "To" }).fill("guard@example.test");
  await page.getByLabel("Subject").fill("Guarded");
  await page.getByRole("textbox", { name: "Message" }).fill("Body");
  page.on("dialog", (dialog) => {
    dialogs.push(`unexpected ${dialog.type()}`);
    void dialog.dismiss();
  });
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page).toHaveURL(/\/dashboard\?saved=1/);
  expect(dialogs).toHaveLength(3);
});

test("closing the tab with unsaved edits triggers the browser's leave prompt", async ({
  context,
}) => {
  const page = await context.newPage();
  await page.goto("/schedules/new");
  await page.getByLabel("Subject").click();
  await page.getByLabel("Subject").fill("Draft subject");
  const dialogPromise = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  const dialog = await dialogPromise;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.accept();
});

test("editing a message body alone marks the form as changed", async ({
  page,
}) => {
  await page.goto("/schedules/new");
  await page.getByRole("textbox", { name: "Message" }).fill("Only the body");
  let asked = false;
  page.once("dialog", (dialog) => {
    asked = true;
    void dialog.dismiss();
  });
  await page.getByRole("link", { name: "Cancel" }).click();
  // Dismissing the confirm keeps the editor open with the draft in place.
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveText(
    "Only the body",
  );
  await expect(page).toHaveURL(/\/schedules\/new$/);
  expect(asked).toBe(true);
});
