import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/workspace");
  await expect(page.getByText("Modo demostración")).toBeVisible();
});

test("aligns sidebar navigation icons and labels in a vertical column", async ({ page }) => {
  const navItems = page.locator("aside nav button");
  await expect(navItems).toHaveCount(5);

  const icons = page.locator("aside nav button span:first-child");
  const firstBox = await icons.first().boundingBox();
  expect(firstBox).not.toBeNull();

  for (let i = 1; i < 5; i++) {
    const box = await icons.nth(i).boundingBox();
    expect(box).not.toBeNull();
    expect(Math.abs((box?.x ?? 0) - (firstBox?.x ?? 0))).toBeLessThanOrEqual(1);
  }
});

test("switches between settings tabs using shadcn accessible tabs component", async ({ page }) => {
  await page.getByRole("button", { name: "Ajustes" }).click();
  const generalTab = page.getByRole("tab", { name: "Publicación" });
  const sourcesTab = page.getByRole("tab", { name: "Fuentes" });

  await expect(generalTab).toBeVisible();
  await expect(sourcesTab).toBeVisible();
  await expect(generalTab).toHaveAttribute("aria-selected", "true");
  await expect(sourcesTab).toHaveAttribute("aria-selected", "false");
  await expect(page.getByRole("heading", { name: "Modo de publicación" })).toBeVisible();

  await sourcesTab.click();
  await expect(generalTab).toHaveAttribute("aria-selected", "false");
  await expect(sourcesTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "Añadir fuente" })).toBeVisible();

  await generalTab.click();
  await expect(generalTab).toHaveAttribute("aria-selected", "true");
  await expect(sourcesTab).toHaveAttribute("aria-selected", "false");
  await expect(page.getByRole("heading", { name: "Modo de publicación" })).toBeVisible();
});

test("switches publishing mode in demo without publishing to Buffer", async ({ page }) => {
  await page.getByRole("button", { name: "Ajustes" }).click();
  const automatic = page.getByRole("button", { name: /Automático/ });
  const review = page.getByRole("button", { name: /Revisión/ });

  await automatic.click();
  await expect(automatic).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/La demo no publica en redes/)).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "Esta pestaña pertenece a una versión anterior" })).toHaveCount(0);

  await review.click();
  await expect(review).toHaveAttribute("aria-pressed", "true");
});

test("offers X for the Software Crafters Barcelona source account", async ({ page }) => {
  await page.getByRole("button", { name: "Ajustes" }).click();
  await page.getByRole("tab", { name: "Fuentes" }).click();
  await page.getByRole("checkbox", { name: "Software Crafters Barcelona" }).check();
  await expect(page.getByRole("checkbox", { name: "X", exact: true })).toBeChecked();
});

test("switches between period tabs in AI statistics view using shadcn tabs component", async ({ page }) => {
  await page.getByRole("button", { name: "Estadísticas" }).click();
  await expect(page.getByRole("heading", { name: /Estadísticas de IA/ })).toBeVisible();

  const allTab = page.getByRole("tab", { name: "Todo" });
  const thirtyDaysTab = page.getByRole("tab", { name: "Últimos 30 días" });
  const sevenDaysTab = page.getByRole("tab", { name: "Últimos 7 días" });

  await expect(allTab).toBeVisible();
  await expect(thirtyDaysTab).toBeVisible();
  await expect(sevenDaysTab).toBeVisible();
  await expect(allTab).toHaveAttribute("aria-selected", "true");
  await expect(thirtyDaysTab).toHaveAttribute("aria-selected", "false");
  await expect(sevenDaysTab).toHaveAttribute("aria-selected", "false");

  await thirtyDaysTab.click();
  await expect(thirtyDaysTab).toHaveAttribute("aria-selected", "true");
  await expect(allTab).toHaveAttribute("aria-selected", "false");

  await sevenDaysTab.click();
  await expect(sevenDaysTab).toHaveAttribute("aria-selected", "true");
  await expect(thirtyDaysTab).toHaveAttribute("aria-selected", "false");

  await allTab.click();
  await expect(allTab).toHaveAttribute("aria-selected", "true");

  // Keyboard arrow navigation test
  await allTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(thirtyDaysTab).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(sevenDaysTab).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(thirtyDaysTab).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(allTab).toHaveAttribute("aria-selected", "true");
});

test("switches between fortnight, week, and month calendar views", async ({ page }) => {
  const fortnight = page.getByRole("tab", { name: "Quincena" });
  const week = page.getByRole("tab", { name: "Semana" });
  const month = page.getByRole("tab", { name: "Mes" });

  await expect(fortnight).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("calendar-day")).toHaveCount(14);

  // Keyboard arrow navigation test
  await fortnight.focus();
  await page.keyboard.press("ArrowRight");
  await expect(week).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(month).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(week).toHaveAttribute("aria-selected", "true");

  await fortnight.click();
  await expect(fortnight).toHaveAttribute("aria-selected", "true");

  await week.click();
  await expect(week).toHaveAttribute("aria-selected", "true");
  await expect(fortnight).toHaveAttribute("aria-selected", "false");
  await expect(page.getByTestId("calendar-day")).toHaveCount(7);

  await month.click();
  await expect(month).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("calendar-day")).toHaveCount(42);

  const now = new Date();
  const currentMonthText = now.toLocaleDateString("es-ES", { month: "long", year: "numeric" });
  const nextMonthDate = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const nextMonthText = nextMonthDate.toLocaleDateString("es-ES", { month: "long", year: "numeric" });
  const periodHeading = page.getByRole("heading", { level: 2 }).first();
  await expect(periodHeading).toHaveText(currentMonthText);

  await page.getByRole("button", { name: "Periodo siguiente" }).click();
  await expect(periodHeading).toHaveText(nextMonthText);

  await page.getByRole("button", { name: "Periodo anterior" }).click();
  await expect(periodHeading).toHaveText(currentMonthText);
});

test("creates an event, prepares only timely reminders, and saves approval as a style example", async ({ page }) => {
  const date = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const eventDate = new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day) + 8));
  const dateValue = eventDate.toISOString().slice(0, 10);

  await page.getByRole("button", { name: "Añadir evento" }).first().click();
  await page.getByLabel("TÍTULO").fill("Playwright Happy Path Event");
  await page.getByLabel("FECHA").fill(dateValue);
  await page.getByLabel("HORA").fill("19:30");
  await page.getByLabel("LUGAR").fill("Barcelona");
  await page.getByLabel("DESCRIPCIÓN").fill("A friendly evening to meet the community and share ideas.");
  await page.getByRole("button", { name: "Crear evento" }).click();

  await expect(page.getByRole("heading", { name: "Playwright Happy Path Event" })).toBeVisible();
  await expect(page.getByText("16 publicaciones previstas")).toBeVisible();

  await page.getByRole("button", { name: "Calendario" }).click();
  const eventPost = page.getByRole("button", { name: /Playwright Happy Path Event/ }).first();
  await eventPost.click();
  await expect(page.getByRole("heading", { name: "Playwright Happy Path Event" }).last()).toBeVisible();
  await expect(page.getByText("Origen de generación desconocido para esta publicación.")).toBeVisible();
  await page.getByRole("button", { name: /Aprobar y guardar ejemplo/ }).click();

  await page.getByRole("button", { name: "Ajustes" }).click();
  await page.getByRole("tab", { name: "Cuentas y redes" }).click();
  await expect(page.getByText("1 ejemplos aprobados").first()).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Ajustes" }).click();
  await page.getByRole("tab", { name: "Cuentas y redes" }).click();
  await expect(page.getByText("1 ejemplos aprobados").first()).toBeVisible();
});

test("expands a crowded day and opens every account's publication, including an uncertain one", async ({ page }) => {
  // Start without demo fixtures so the eight posts on the reminder day are unambiguous.
  await page.evaluate(() => localStorage.setItem("findly-state-v1", JSON.stringify({ events: [], posts: [], mode: "review" })));
  await page.reload();
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const dateFromToday = (days: number) => new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day) + days)).toISOString().slice(0, 10);
  const reminderDate = dateFromToday(1);

  await page.getByRole("button", { name: "Añadir evento" }).first().click();
  await page.getByLabel("TÍTULO").fill("Eight channel event");
  await page.getByLabel("FECHA").fill(dateFromToday(8));
  await page.getByLabel("HORA").fill("19:30");
  await page.getByRole("button", { name: "Crear evento" }).click();
  await page.getByRole("button", { name: "Calendario" }).click();

  const reminderDay = page.locator(`[data-testid="calendar-day"][data-calendar-date="${reminderDate}"]`);
  const periodHeading = page.getByRole("heading", { level: 2 }).first();
  const period = await periodHeading.textContent();
  expect(period).not.toBeNull();
  const expand = reminderDay.getByRole("button", { name: `Mostrar 5 publicaciones más del ${reminderDate}` });
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  await expand.focus();
  await page.keyboard.press("Enter");
  await expect(reminderDay.getByRole("button", { name: `Mostrar menos publicaciones del ${reminderDate}` })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("tab", { name: "Quincena" })).toHaveAttribute("aria-selected", "true");
  await expect(periodHeading).toHaveText(period!);
  await expect(reminderDay.getByRole("button", { name: "Eight channel event · Barcelona JUG · LinkedIn · Pendiente de revisión" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(reminderDay.getByRole("button", { name: "Eight channel event · Barcelona JUG · X · Pendiente de revisión" })).toBeFocused();

  const channels = [
    ["Personal", "LinkedIn"], ["Personal", "X"], ["Personal", "Bluesky"],
    ["Barcelona JUG", "LinkedIn"], ["Barcelona JUG", "X"],
    ["Software Crafters Barcelona", "LinkedIn"], ["Software Crafters Barcelona", "Bluesky"], ["Software Crafters Barcelona", "X"],
  ];
  for (const [account, network] of channels) {
    const post = reminderDay.getByRole("button", { name: `Eight channel event · ${account} · ${network} · Pendiente de revisión` });
    await expect(post).toContainText(`${account} · ${network}`);
    await post.focus();
    await page.keyboard.press("Enter");
    await expect(periodHeading).toHaveText(period!);
    await page.getByRole("button", { name: /Aprobar y guardar ejemplo/ }).click();
    await expect(reminderDay.getByRole("button", { name: `Eight channel event · ${account} · ${network} · Aprobada` })).toBeVisible();
  }

  // Simulate an uncertain provider result on a formerly hidden post; no Buffer call is made in demo mode.
  await expect.poll(() => page.evaluate((date) => {
    const state = JSON.parse(localStorage.getItem("findly-state-v1")!);
    return state.posts.filter((item: { date: string; status: string }) => item.date === date && item.status === "approved").length;
  }, reminderDate)).toBe(8);
  await page.evaluate((date) => {
    const state = JSON.parse(localStorage.getItem("findly-state-v1")!);
    const post = state.posts.find((item: { date: string; account: string; network: string }) => item.date === date && item.account === "Software Crafters Barcelona" && item.network === "Bluesky");
    post.status = "needs_reconciliation";
    post.lastError = "Resultado incierto simulado";
    localStorage.setItem("findly-state-v1", JSON.stringify(state));
  }, reminderDate);
  await page.reload();
  await reminderDay.getByRole("button", { name: `Mostrar 5 publicaciones más del ${reminderDate}` }).click();
  await reminderDay.getByRole("button", { name: "Eight channel event · Software Crafters Barcelona · Bluesky · Pendiente de conciliación" }).click();
  await expect(page.getByText("Resultado incierto simulado")).toBeVisible();
  await expect(page.getByLabel("ID confirmado del post de Buffer")).toBeVisible();
});

test("extracts event details from a pasted URL and lets the owner review the result", async ({ page }) => {
  const eventDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10);
  await page.route("**/api/events/extract", async (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({ url: "https://luma.com/community-night" });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        event: { title: "Community Night", date: eventDate, time: "19:00", place: "Barcelona", description: "Meet the community.", url: "https://luma.com/community-night" },
        missingFields: [],
      }),
    });
  });

  await page.getByRole("button", { name: "Añadir evento" }).first().click();
  await page.getByLabel("URL del evento").fill("https://luma.com/community-night");
  await page.getByRole("button", { name: "Extraer datos del evento" }).click();
  await expect(page.getByLabel("TÍTULO")).toHaveValue("Community Night");
  await expect(page.getByLabel("FECHA")).toHaveValue(eventDate);
  await expect(page.getByLabel("HORA")).toHaveValue("19:00");
  await expect(page.getByLabel("LUGAR")).toHaveValue("Barcelona");
  await expect(page.getByLabel("DESCRIPCIÓN")).toHaveValue("Meet the community.");
  await expect(page.getByRole("status")).toHaveText("Datos extraídos. Revísalos antes de crear el evento.");

  await page.getByRole("button", { name: "Crear evento" }).click();
  await expect(page.getByRole("heading", { name: "Community Night", exact: true })).toBeVisible();
});

test("stores a Luma iCal source linked to multiple accounts", async ({ page }) => {
  await page.getByRole("button", { name: "Ajustes" }).click();
  await page.getByRole("tab", { name: "Fuentes" }).click();
  await page.getByLabel("Nombre de la fuente").fill("BarcelonaJS Luma");
  await page.getByLabel("URL de suscripción iCal").fill("https://calendar.example.com/barcelonajs.ics");
  await page.getByRole("checkbox", { name: "Personal" }).check();
  await page.getByRole("checkbox", { name: "Barcelona JUG" }).check();
  await page.getByRole("button", { name: "Guardar fuente" }).click();

  const source = page.getByRole("article").filter({ hasText: "BarcelonaJS Luma" });
  await expect(source).toContainText("Luma · iCal");
  await expect(source).toContainText("Personal");
  await expect(source).toContainText("Barcelona JUG");
  await expect(page.getByText("La demo guarda las fuentes en este navegador, pero no consulta feeds. Conecta Supabase para importar eventos.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sincronizar ahora" })).toBeDisabled();

  await expect(source.getByRole("checkbox", { name: "Activa" })).toBeChecked();
  await source.getByRole("checkbox", { name: "Activa" }).uncheck();
  await source.getByRole("button", { name: "Editar fuente BarcelonaJS Luma" }).click();
  await page.getByLabel("URL de suscripción iCal").fill("https://calendar.example.com/updated.ics");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByRole("status")).toHaveText("Fuente actualizada en el navegador.");
  await expect(source.getByRole("checkbox", { name: "Activa" })).not.toBeChecked();
  await page.reload();
  await page.getByRole("button", { name: "Ajustes" }).click();
  await page.getByRole("tab", { name: "Fuentes" }).click();
  const restored = page.getByRole("article").filter({ hasText: "BarcelonaJS Luma" });
  await expect(restored.getByRole("checkbox", { name: "Activa" })).not.toBeChecked();
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain("BarcelonaJS Luma");
    void dialog.accept();
  });
  await restored.getByRole("button", { name: "Eliminar" }).click();
  await expect(page.getByText("Aún no hay fuentes configuradas.")).toBeVisible();
});


test("active sends cannot be confirmed missing, while settled uncertain sends can", async ({ page }) => {
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("findly-state-v1") ?? "{}");
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    state.events = [{ id: "reconcile-event", title: "Reconciliation event", date, time: "19:00", place: "Barcelona", description: "", source: "Manual" }];
    state.posts = [{ id: "reconcile-post", eventId: "reconcile-event", date, time: "13:00", account: "Personal", network: "LinkedIn", text: "A post", status: "scheduling" }];
    localStorage.setItem("findly-state-v1", JSON.stringify(state));
  });
  await page.reload();
  await page.getByRole("button", { name: /Reconciliation event/ }).click();
  await expect(page.getByText(/El envío puede seguir en curso/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirmar que está programada" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirmar ausencia y permitir reintento" })).toHaveCount(0);

  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("findly-state-v1") ?? "{}");
    state.posts[0].status = "needs_reconciliation";
    localStorage.setItem("findly-state-v1", JSON.stringify(state));
  });
  await page.reload();
  await page.getByRole("button", { name: /Reconciliation event/ }).click();
  await expect(page.getByRole("checkbox", { name: /He revisado el canal/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirmar ausencia y permitir reintento" })).toBeDisabled();
});

test("deletes an event from the events list", async ({ page }) => {
  await page.getByRole("button", { name: "Añadir evento" }).first().click();
  await page.getByLabel("TÍTULO").fill("Temporary Event to Delete");
  await page.getByLabel("FECHA").fill("2026-12-15");
  await page.getByLabel("HORA").fill("10:00");
  await page.getByRole("button", { name: "Crear evento" }).click();

  await expect(page.getByRole("heading", { name: "Temporary Event to Delete" })).toBeVisible();
  const eventCard = page.getByRole("article").filter({ hasText: "Temporary Event to Delete" });
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain("Temporary Event to Delete");
    void dialog.accept();
  });
  await eventCard.getByRole("button", { name: /Eliminar evento/ }).click();
  await expect(page.getByRole("heading", { name: "Temporary Event to Delete" })).toHaveCount(0);
});


test("creates an event for selected accounts only and retains the selection after reload", async ({ page }) => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const date = new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day) + 30)).toISOString().slice(0, 10);
  await page.getByRole("button", { name: "Añadir evento" }).first().click();
  await page.getByLabel("TÍTULO").fill("Selected account event");
  await page.getByLabel("FECHA").fill(date);
  await page.getByLabel("HORA").fill("19:00");
  await page.getByRole("checkbox", { name: "Barcelona JUG" }).uncheck();
  await page.getByRole("checkbox", { name: "Software Crafters Barcelona" }).uncheck();
  await page.getByRole("checkbox", { name: "Personal" }).uncheck();
  await expect(page.getByRole("button", { name: "Crear evento" })).toBeDisabled();
  await page.getByRole("checkbox", { name: "Personal" }).check();
  await page.getByRole("button", { name: "Crear evento" }).click();
  await expect(page.getByText("9 publicaciones previstas")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Eventos" }).click();
  await expect(page.getByText("9 publicaciones previstas")).toBeVisible();
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem("findly-state-v1") ?? "{}"));
  expect(state.events[0].accountIds).toEqual(["acc-personal"]);
  expect([...new Set(state.posts.map((post: { account: string }) => post.account))]).toEqual(["Personal"]);
});

test("discards a review draft and preserves scheduled posts", async ({ page }) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  await page.evaluate((date) => localStorage.setItem("findly-state-v1", JSON.stringify({
    events: [{ id: "draft-event", title: "Borrado de prueba", date, time: "19:00", place: "Barcelona", description: "Prueba", source: "Manual" }],
    posts: [
      { id: "draft-one", eventId: "draft-event", date, time: "13:00", account: "Personal", network: "LinkedIn", text: "Borrador de prueba", status: "review" },
      { id: "scheduled-one", eventId: "draft-event", date, time: "14:00", account: "Personal", network: "X", text: "Programada", status: "scheduled", bufferPostId: "buffer-id" },
    ], mode: "review",
  })), today);
  await page.reload();
  await page.getByRole("button", { name: "Borrado de prueba · Personal · LinkedIn · Pendiente de revisión" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Eliminar borrador" }).click();
  await expect(page.getByText("Borrador eliminado.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Borrado de prueba · Personal · LinkedIn · Pendiente de revisión" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Borrado de prueba · Personal · LinkedIn · Pendiente de revisión" })).toHaveCount(0);
  await page.getByRole("button", { name: "Borrado de prueba · Personal · X · Programada" }).click();
  await expect(page.getByRole("button", { name: "Eliminar borrador" })).toHaveCount(0);
});

test("shows safe generation diagnostics on the affected draft", async ({ page }) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  await page.evaluate((date) => localStorage.setItem("findly-state-v1", JSON.stringify({
    events: [{ id: "diagnostic-event", title: "Diagnostic event", date, time: "19:00", place: "", description: "", source: "Manual" }],
    posts: [{ id: "diagnostic-post", eventId: "diagnostic-event", date, time: "13:00", account: "Personal", network: "LinkedIn", text: "Basic text", status: "review", generationOrigin: "fallback", generationErrorCode: "rate_limited" }],
    mode: "review",
  })), today);
  await page.reload();
  await page.getByRole("button", { name: "Calendario" }).click();
  await page.getByRole("button", { name: /Diagnostic event.*Personal.*LinkedIn/ }).click();
  await expect(page.getByText(/No se pudo generar con IA; se creó un borrador básico/)).toBeVisible();
  await expect(page.getByText(/El proveedor de IA alcanzó su límite de solicitudes/)).toBeVisible();
});

test("cancelling deletion confirmation leaves the item unchanged", async ({ page }) => {
  await page.getByRole("button", { name: "Añadir evento" }).first().click();
  await page.getByLabel("TÍTULO").fill("Event Kept After Cancel");
  await page.getByLabel("FECHA").fill("2026-12-20");
  await page.getByLabel("HORA").fill("11:00");
  await page.getByRole("button", { name: "Crear evento" }).click();

  const eventCard = page.getByRole("article").filter({ hasText: "Event Kept After Cancel" });
  await expect(eventCard).toBeVisible();

  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain("Event Kept After Cancel");
    void dialog.dismiss();
  });
  await eventCard.getByRole("button", { name: /Eliminar evento/ }).click();
  await expect(page.getByRole("heading", { name: "Event Kept After Cancel" })).toBeVisible();
});

test("retires a source with imported events instead of deleting it", async ({ page }) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  await page.evaluate((date) => localStorage.setItem("findly-state-v1", JSON.stringify({
    events: [{ id: "imported-event", title: "Evento importado", date, time: "19:00", place: "Barcelona", description: "", source: "Luma", sourceId: "imported-source" }],
    posts: [{ id: "imported-post", eventId: "imported-event", date, time: "13:00", account: "Personal", network: "LinkedIn", text: "Borrador importado", status: "review" }],
    mode: "review",
    sources: [
      { id: "imported-source", name: "Fuente importada", type: "luma_ical", url: "https://example.com/a.ics", enabled: true, accountIds: ["acc-personal"], eventCount: 3 },
      { id: "empty-source", name: "Fuente vacía", type: "luma_ical", url: "https://example.com/b.ics", enabled: true, accountIds: ["acc-personal"], eventCount: 0 },
    ],
  })), today);
  await page.reload();
  await page.getByRole("button", { name: "Ajustes" }).click();
  await page.getByRole("tab", { name: "Fuentes" }).click();
  const imported = page.getByRole("article").filter({ hasText: "Fuente importada" });
  const empty = page.getByRole("article").filter({ hasText: "Fuente vacía" });
  await expect(imported.getByRole("button", { name: "Eliminar" })).toHaveCount(0);
  await expect(empty.getByRole("button", { name: "Retirar" })).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.accept());
  await imported.getByRole("button", { name: "Retirar" }).click();
  await expect(page.getByText("Se conservan sus eventos y publicaciones.")).toBeVisible();
  await expect(imported).toHaveCount(0);
  await expect(empty).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Calendario" }).click();
  await expect(page.getByRole("button", { name: /Evento importado.*Personal.*LinkedIn/ })).toBeVisible();
});

test("navigates to Revisiones tab, filters posts, approves single and batch, and sees empty state", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("findly-state-v1", JSON.stringify({
    events: [
      { id: "rev-ev-1", title: "Review Event Alpha", date: "2026-11-15", time: "18:00", place: "Madrid", description: "Alpha event", source: "Manual" },
    ],
    posts: [
      { id: "rev-post-1", eventId: "rev-ev-1", date: "2026-11-14", time: "10:00", account: "Personal", network: "LinkedIn", text: "Text for Alpha LinkedIn", status: "review" },
      { id: "rev-post-2", eventId: "rev-ev-1", date: "2026-11-14", time: "11:00", account: "Personal", network: "X", text: "Text for Alpha X", status: "review" },
      { id: "rev-post-3", eventId: "rev-ev-1", date: "2026-11-14", time: "12:00", account: "Personal", network: "Bluesky", text: "Text for Alpha Bluesky failed", status: "failed", lastError: "Buffer channel disconnected" },
    ],
    mode: "review",
  })));

  await page.reload();

  // The sidebar should show Revisiones with badge 3 (2 review + 1 failed)
  const reviewsNav = page.getByRole("button", { name: /Revisiones/ });
  await expect(reviewsNav).toBeVisible();
  await expect(reviewsNav).toContainText("3");

  await reviewsNav.click();
  await expect(page.getByRole("heading", { name: "Revisiones", level: 1 })).toBeVisible();

  // Test filters
  const allReviewsTab = page.getByRole("tab", { name: /^Todas/ });
  const pendingReviewsTab = page.getByRole("tab", { name: /Pendientes de revisión/ });
  const failedReviewsTab = page.getByRole("tab", { name: /Fallidas/ });

  await pendingReviewsTab.click();
  await expect(page.getByText("Text for Alpha LinkedIn")).toBeVisible();
  await expect(page.getByText("Text for Alpha Bluesky failed")).toHaveCount(0);

  await failedReviewsTab.click();
  await expect(page.getByText("Text for Alpha Bluesky failed")).toBeVisible();
  await expect(page.getByText("Error de Buffer: Buffer channel disconnected")).toBeVisible();
  await expect(page.getByText("Text for Alpha LinkedIn")).toHaveCount(0);

  // Return to all
  await allReviewsTab.click();
  await expect(allReviewsTab).toHaveAttribute("aria-selected", "true");

  // Keyboard arrow navigation test
  await allReviewsTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(pendingReviewsTab).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(failedReviewsTab).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(allReviewsTab).toHaveAttribute("aria-selected", "true");

  // Test opening modal via Editar
  await page.getByRole("button", { name: "Editar" }).first().click();
  await expect(page.getByRole("heading", { name: "Review Event Alpha" }).last()).toBeVisible();
  await page.getByRole("button", { name: "Cerrar" }).click();

  // Test batch approve for the event
  const batchApproveBtn = page.getByRole("button", { name: /Aprobar todas/ });
  await expect(batchApproveBtn).toContainText("2");
  await batchApproveBtn.click();

  // Now only the failed post remains in Revisiones
  await expect(page.getByText("Text for Alpha LinkedIn")).toHaveCount(0);
  await expect(page.getByText("Text for Alpha Bluesky failed")).toBeVisible();
  await expect(reviewsNav).toContainText("1");

  // Move away from the toast stack so hover does not pause its dismissal.
  await page.mouse.move(0, 0);
  await expect(page.locator('[aria-label="Notificaciones"] [data-type="success"]')).toHaveCount(0, { timeout: 10000 });

  // Discard/remove the failed post
  page.once("dialog", (dialog) => {
    void dialog.accept();
  });
  await page.getByRole("button", { name: "Eliminar" }).click();

  // Empty state should now be displayed
  await expect(page.getByRole("heading", { name: "¡Todo al día!" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ver Calendario" })).toBeVisible();
});

test("allows changing publication date and retrying AI generation in detail modal", async ({ page }) => {
  const date = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const eventDate = new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day) + 8));
  const dateValue = eventDate.toISOString().slice(0, 10);

  await page.getByRole("button", { name: "Añadir evento" }).first().click();
  await page.getByLabel("TÍTULO").fill("Reschedule Modal Event");
  await page.getByLabel("FECHA").fill(dateValue);
  await page.getByLabel("HORA").fill("18:00");
  await page.getByRole("button", { name: "Crear evento" }).click();

  await page.getByRole("button", { name: "Calendario" }).click();
  const eventPost = page.getByRole("button", { name: /Reschedule Modal Event/ }).first();
  await eventPost.click();

  const dateInput = page.getByLabel("Fecha programada");
  const timeInput = page.getByLabel("Hora programada");
  await expect(dateInput).toBeVisible();
  await expect(timeInput).toBeVisible();

  const retryAiBtn = page.getByRole("button", { name: "Reintentar generación con IA" });
  await expect(retryAiBtn).toBeVisible();
  await retryAiBtn.click();
  await expect(page.getByText("En la demo la regeneración con IA no está disponible.")).toBeVisible();

  // Test changing schedule date
  const newDate = new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day) + 2)).toISOString().slice(0, 10);
  await dateInput.fill(newDate);
  await timeInput.fill("15:30");
  await page.getByRole("button", { name: "Guardar cambios" }).click();

  // Modal closes and changes are saved
  await expect(page.getByText("DETALLE DE PUBLICACIÓN")).not.toBeVisible();
});

test("views planned publications list, edits/reschedules and deletes a post, and paginates compact events", async ({ page }) => {
  await page.getByRole("button", { name: "Eventos" }).click();

  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const eventDate = new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day) + 10)).toISOString().slice(0, 10);

  await page.getByRole("button", { name: "Añadir evento" }).first().click();
  await page.getByLabel("TÍTULO").fill("Compact UX Event");
  await page.getByLabel("FECHA").fill(eventDate);
  await page.getByLabel("HORA").fill("17:00");
  await page.getByRole("button", { name: "Crear evento" }).click();

  const eventArticle = page.getByRole("article").filter({ hasText: "Compact UX Event" });
  await expect(eventArticle).toBeVisible();
  await expect(eventArticle.getByText("publicaciones previstas")).toBeVisible();

  // Expand the planned publications list
  const toggleBtn = eventArticle.getByRole("button", { name: /Ver \(/ });
  await expect(toggleBtn).toBeVisible();
  await toggleBtn.click();

  // Verify planned publications are listed with edit action
  const editBtn = eventArticle.getByRole("button", { name: "Editar / Reprogramar" }).first();
  await expect(editBtn).toBeVisible();
  await editBtn.click();

  // Verify PostDetailModal opens with "DETALLE DE PUBLICACIÓN", edit text and schedule, and save
  await expect(page.getByText("DETALLE DE PUBLICACIÓN")).toBeVisible();
  const textInput = page.getByLabel("TEXTO DE LA PUBLICACIÓN");
  await textInput.fill("Updated text from event list");
  const timeInput = page.getByLabel("Hora programada");
  await timeInput.fill("16:45");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("DETALLE DE PUBLICACIÓN")).not.toBeVisible();

  // Verify the updated text is visible in the event's planned publication item
  const updatedPostItem = eventArticle.getByTestId("planned-post-item").filter({ hasText: "Updated text from event list" });
  await expect(updatedPostItem).toBeVisible();
  await expect(updatedPostItem).toContainText("16:45");

  // Re-open via that publication item and verify the saved text and schedule persisted
  await updatedPostItem.getByRole("button", { name: "Editar / Reprogramar" }).click();
  await expect(page.getByText("DETALLE DE PUBLICACIÓN")).toBeVisible();
  await expect(textInput).toHaveValue("Updated text from event list");
  await expect(timeInput).toHaveValue("16:45");
  await page.getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(page.getByText("DETALLE DE PUBLICACIÓN")).not.toBeVisible();

  // Delete a post from inside the expanded list
  page.once("dialog", (dialog) => {
    void dialog.accept();
  });
  await eventArticle.getByRole("button", { name: "Eliminar" }).last().click();
  await expect(page.getByText("Borrador eliminado.")).toBeVisible();

  // Verify scheduled posts cannot be deleted without external synchronization
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("findly-state-v1") ?? "{}");
    const reviewPost = state.posts.find((p: { status: string }) => p.status === "review");
    if (reviewPost) {
      reviewPost.status = "scheduled";
      localStorage.setItem("findly-state-v1", JSON.stringify(state));
    }
  });
  await page.reload();
  await page.getByRole("button", { name: "Eventos" }).click();
  const reloadedArticle = page.getByRole("article").filter({ hasText: "Compact UX Event" });
  await reloadedArticle.getByRole("button", { name: /Ver \(/ }).click();
  const scheduledItem = reloadedArticle.getByTestId("planned-post-item").filter({ hasText: "Programada" });
  await expect(scheduledItem.getByRole("button", { name: "Eliminar" })).toHaveCount(0);

  // Verify pagination, event cards on each page, and empty-event generation CTA
  await page.evaluate(() => {
    const base = new Date();
    const events = Array.from({ length: 7 }, (_, i) => {
      const future = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + 20 + i));
      return {
        id: `mock-event-${i + 1}`,
        title: `Event Number ${i + 1}`,
        date: future.toISOString().slice(0, 10),
        time: "10:00",
        place: "Barcelona",
        description: `Description for event ${i + 1}`,
        source: "Manual",
      };
    });
    const state = JSON.parse(localStorage.getItem("findly-state-v1") ?? "{}");
    state.events = events;
    state.posts = [];
    localStorage.setItem("findly-state-v1", JSON.stringify(state));
  });

  await page.reload();
  await page.getByRole("button", { name: "Eventos" }).click();

  // Notice for 0 planned publications should be visible on mock events
  await expect(page.getByText("Este evento no tiene publicaciones programadas.").first()).toBeVisible();
  const generateBtn = page.getByRole("button", { name: "Generar publicaciones" }).first();
  await expect(generateBtn).toBeVisible();

  // Generate publications from the empty-event CTA and verify they appear for that event
  await generateBtn.click();
  const generatedEventArticle = page.getByRole("article").filter({ hasText: "Event Number 7" });
  await expect(generatedEventArticle.getByText("publicaciones previstas")).toBeVisible();
  await expect(generatedEventArticle.getByRole("button", { name: /Ocultar/ })).toBeVisible();

  // Pagination should be displayed
  await expect(page.getByRole("navigation", { name: "Paginación" })).toBeVisible();
  await expect(page.getByText(/Mostrando 1 - 6 de 7 eventos/)).toBeVisible();

  const eventCards = page.getByRole("article").filter({ hasText: /Event Number [1-7]/ });
  const expectEvents = async (visible: number[]) => {
    await expect(eventCards).toHaveCount(visible.length);
    for (let i = 1; i <= 7; i++) {
      const title = page.getByText(`Event Number ${i}`, { exact: true });
      if (visible.includes(i)) await expect(title).toBeVisible();
      else await expect(title).toHaveCount(0);
    }
  };
  await expectEvents([7, 6, 5, 4, 3, 2]);

  // Click next page
  await page.getByRole("button", { name: "Ir a la página siguiente" }).click();
  await expect(page.getByText(/Mostrando 7 - 7 de 7 eventos/)).toBeVisible();
  await expectEvents([1]);

  // Click previous page
  await page.getByRole("button", { name: "Ir a la página anterior" }).click();
  await expect(page.getByText(/Mostrando 1 - 6 de 7 eventos/)).toBeVisible();
  await expectEvents([7, 6, 5, 4, 3, 2]);
});

test("opens Substack publications dialog with dark mode contrast and allows generating posts", async ({ page }) => {
  await page.getByRole("button", { name: "Ajustes" }).click();
  await page.getByRole("tab", { name: "Fuentes" }).click();

  // Create Substack source
  await page.getByLabel("Tipo de fuente").selectOption("substack");
  await page.getByLabel("Nombre de la fuente").fill("Etsi Deus non daretur");
  await page.getByLabel("URL de Substack").fill("https://etsideus.substack.com/feed");
  await page.getByRole("checkbox", { name: "Personal" }).check();
  await page.getByRole("button", { name: "Guardar fuente" }).click();

  const sourceCard = page.getByRole("article").filter({ hasText: "Etsi Deus non daretur" });
  await expect(sourceCard).toBeVisible();
  await expect(sourceCard).toContainText("Substack");

  // Emulate dark mode to ensure dark mode contrast and styling
  await page.emulateMedia({ colorScheme: "dark" });

  // Open the Substack publications dialog
  await sourceCard.getByRole("button", { name: "Ver publicaciones" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Publicaciones de Etsi Deus non daretur" })).toBeVisible();

  // Verify modal article content
  await expect(dialog.getByText("Publicación de demostración en Substack")).toBeVisible();
  await expect(dialog.getByText("Leer en Substack")).toBeVisible();

  // Generate posts
  const generateBtn = dialog.getByRole("button", { name: "Generar posts" });
  await expect(generateBtn).toBeVisible();
  await generateBtn.click();

  await expect(dialog.getByText("Borradores creados")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Regenerar posts" })).toBeVisible();

  // Close dialog via footer button
  await dialog.getByRole("button", { name: "Cerrar" }).first().click();
  await expect(dialog).not.toBeVisible();

  // Re-open and verify closing via shadcn dialog X close button
  await sourceCard.getByRole("button", { name: "Ver publicaciones" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Cerrar").click();
  await expect(dialog).not.toBeVisible();
});

