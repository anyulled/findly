import { expect, test } from "@playwright/test";

test("keeps overrides scoped by account and network and restores inheritance", async ({ page }) => {
  await page.goto("/workspace?settings=accounts&account=acc-personal&network=LinkedIn");
  const account = page.getByRole("combobox", { name: "Cuenta", exact: true });
  const prompt = page.getByRole("textbox", { name: /Prompt de sistema/ });
  const save = page.getByRole("button", { name: "Guardar cambios" });
  await expect(account).toHaveValue("acc-personal");
  await page.getByLabel("Personalizar", { exact: true }).check();
  await prompt.fill("Personal LinkedIn · un ejemplo concreto");
  await page.getByText("Ver instrucciones efectivas").click();
  await expect(page.locator("details pre")).toContainText("Personal LinkedIn · un ejemplo concreto");
  await save.click();
  await expect(page.getByText("Cambios guardados en este navegador.")).toBeVisible();
  await page.getByRole("button", { name: /^X Heredado/ }).click();
  await expect(prompt).toHaveCount(0);
  await page.getByLabel("Personalizar", { exact: true }).check();
  await prompt.fill("Personal X · breve");
  await save.click();
  await account.selectOption("acc-barcelona-jug");
  await expect(prompt).toHaveCount(0);
  await expect(page.getByLabel("Usar voz de la cuenta")).toBeChecked();
  await account.selectOption("acc-personal");
  await expect(prompt).toHaveValue("Personal LinkedIn · un ejemplo concreto");
  await page.getByRole("button", { name: /^X Personalizado/ }).click();
  await page.reload();
  await expect(prompt).toHaveValue("Personal X · breve");
  await page.getByLabel("Usar voz de la cuenta").check();
  await save.click();
  await page.reload();
  await expect(prompt).toHaveCount(0);
  await page.getByRole("button", { name: /^LinkedIn Personalizado/ }).click();
  await expect(prompt).toHaveValue("Personal LinkedIn · un ejemplo concreto");
});

test("supports keyboard navigation, warns on unsaved edits and preserves the draft on cancel", async ({ page }) => {
  await page.goto("/workspace?settings=general");
  await page.getByRole("tab", { name: "Publicación" }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Cuentas y redes" })).toHaveAttribute("aria-selected", "true");
  const voice = page.getByLabel("Voz predeterminada de la cuenta");
  await voice.fill("Sin guardar");
  page.once("dialog", dialog => dialog.dismiss());
  await page.getByRole("tab", { name: "Fuentes" }).click();
  await expect(voice).toHaveValue("Sin guardar");
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(voice).not.toHaveValue("Sin guardar");
  await page.getByRole("tab", { name: "Fuentes" }).click();
  await expect(page.getByRole("heading", { name: "Añadir fuente" })).toBeVisible();
});

test("reaches account settings on mobile without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/workspace");
  await page.getByLabel("Navegación", { exact: true }).selectOption("Ajustes");
  await page.getByRole("tab", { name: "Cuentas y redes" }).click();
  await page.getByRole("button", { name: /^Bluesky/ }).click();
  await page.getByLabel("Personalizar", { exact: true }).check();
  await expect(page.getByLabel("Prompt de sistema para Bluesky")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("routes a failed post to the right account and network without resubmitting", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("findly-state-v1", JSON.stringify({
    events: [{ id: "event", title: "Test", date: "2099-01-15", time: "15:00", place: "", description: "", source: "Manual" }],
    posts: [{ id: "failed", eventId: "event", account: "Barcelona JUG", accountId: "acc-barcelona-jug", network: "X",
      date: "2099-01-08", time: "13:00", status: "failed", text: "Test", lastError: "Channel not found" }],
  })));
  await page.goto("/workspace");
  await page.getByRole("button", { name: /Revisiones/ }).click();
  await page.getByRole("button", { name: "Revisar canal" }).click();
  await expect(page.getByRole("combobox", { name: "Cuenta", exact: true })).toHaveValue("acc-barcelona-jug");
  await expect(page.getByRole("button", { name: /^X Heredado/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/settings=accounts&account=acc-barcelona-jug&network=X/);
});

test("never substitutes another network when a saved link is unavailable", async ({ page }) => {
  await page.goto("/workspace?settings=accounts&account=acc-barcelona-jug&network=Bluesky");
  await expect(page.getByRole("tabpanel").getByRole("alert")).toContainText("no está disponible");
  await expect(page.getByLabel("Voz predeterminada de la cuenta")).toHaveCount(0);
  await page.getByRole("button", { name: "Ver cuentas" }).click();
  await expect(page.getByLabel("Voz predeterminada de la cuenta")).toBeVisible();
});
