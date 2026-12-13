# Testing

## End-to-end happy paths

The Playwright suite runs against the Next.js app in demo mode with an isolated browser context and an empty local store. This exercises the real UI and browser persistence while keeping Supabase, Groq, Buffer, Meetup, and Luma credentials and network services out of the run. These tests do not claim to verify provider integrations; add integration coverage when those services are available.

The current E2E coverage checks:

- Public landing at `/`, the top-right **Acceder** link into `/workspace`, and responsive layout at 375, 768, 1024 and 1440 pixels.
- Sidebar navigation column alignment verifying that the section navigation icons start within 1px of each other horizontally in the initial `/workspace` state.
- Switching between settings tabs (Publicación, Cuentas y redes and Fuentes) using the accessible shadcn Tabs component.
- Switching the publishing mode in demo mode without contacting Buffer.
- Switching between period tabs in AI statistics view (Todo, Últimos 30 días, Últimos 7 días) using the accessible shadcn Tabs component.
- Switching the calendar between its default fortnight, week, and month views using the accessible shadcn Tabs component.
- Filtering publications in the Revisiones view (Todas, Pendientes de revisión, Fallidas) using accessible Tabs with status counter badges.
- Creating an event eight days ahead, which leaves the one-week and one-day reminders in range and omits the two-week reminder. The generated drafts cover all seven configured social channels.
- Approving a draft, recording it as a style example, and retaining that approval after a page reload.
- Expanding a day with seven publications, opening and approving each account/channel with the keyboard, and opening a simulated uncertain publication that was initially hidden. This checks access to the existing reconciliation UI in demo mode; it does not exercise Buffer.
- Pasting an event URL, receiving mocked extracted details from the route, reviewing the populated fields, and saving the event.
- Opening the publication detail modal to interactively adjust scheduled date/time and triggering the «✨ Reintentar con IA» action.
- Distinguishing an active Buffer send from an uncertain result: absence cannot be confirmed while the send is active.

## Unit tests and coverage

`npm run test:unit` runs logic tests with Node's built-in `node:test` runner through `tsx`. These tests need no browser, service credentials, or network access.

Every TypeScript business-logic module directly under `src/lib/` must maintain at least 80% line coverage on its own. The `Coverage (80%)` CI job runs the unit suite with `c8 --all` and checks every matching module per file, including modules that no test imports. This prevents a highly covered module from masking an untested one and prevents new modules from silently escaping the gate.

In addition to line coverage, CI enforces the strict CRAP (Change Risk Anti-Patterns) metric quality gate (`npm run test:crap`) and code duplication detection (`npm run test:duplication`). Every function in `src/lib/*.ts` must respect an absolute threshold of CRAP <= 10 ($\text{CRAP}(m) = CC(m)^2 \times (1 - \text{cov}(m))^3 + CC(m)$). Functions exceeding this threshold represent an unsafe combination of cyclomatic complexity and insufficient coverage and fail the CI check. Furthermore, `jscpd` inspects `src/` ensuring 0 duplicate clones (<= 1% duplication threshold) across the entire codebase.

The gate measures `src/lib/*.ts`, where deterministic domain and provider logic belongs. UI components and Next.js route wiring are exercised by the Playwright E2E suite; Supabase client construction wrappers are configuration glue rather than domain logic. Keep route handlers thin and move testable rules into `src/lib/` so the coverage gate sees them.

The event URL extractor is covered by fetch-mocked unit cases for JSON-LD, metadata fallback, Madrid time conversion, unsupported hosts, redirects and response bounds. These cases verify parser behavior without requesting live Meetup or Luma pages. The authenticated sync request's same-origin guard has unit coverage; the demo E2E verifies that feed sync stays disabled without Supabase credentials. Source targeting tests exercise the shared account selection rule, missing reminder keys, and the Luma generation and dispatch orchestration with mocked repositories and generators in both review and automatic modes. A source with no associated enabled accounts produces no drafts. Manual events save their explicit account selection, and orchestration tests exercise that selection through initial generation and a partially missing reminder retry; older events without an explicit selection retain the earlier all-enabled-accounts behavior. Playwright checks the account picker, empty selection guard, and persisted demo selection.

The OAuth callback tests exercise code exchange success and failure with a simulated exchange function. A successful callback without a `next` parameter goes to `/workspace`. Redirect destinations are resolved against the application origin, and external, protocol-relative, backslash-normalized, and credential-bearing values fall back to `/`. These tests do not contact Supabase or exercise a live OAuth provider.

Missing Next.js Server Action errors are unit tested so deployment-skew failures can be distinguished from ordinary save and network errors. The recovery control reloads only when explicitly selected; it does not replay the attempted mode change. For a two-build smoke test, open Publicación on production build A with a test owner session, then serve a separately built B on the same origin. Click Automático in the still-open tab. Verify a missing-action response, the recovery notice and zero writes to app_settings. Reload using the notice, verify the persisted mode and zero replays, then deliberately switch once and check for exactly one write. This was exercised locally with simulated Supabase auth and storage. It is separate from the demo suite.

`e2e/settings.spec.ts` covers keyboard navigation, draft preservation, account/network isolation, inheritance, preview, mobile width and the failed-post shortcut. These browser tests use demo storage and do not send posts.

The required `Database migrations` CI check uses an isolated local Postgres database. It first applies migrations through `202610310006`, seeds duplicate legacy aliases and deliberately conflicting account/channel/post rows, verifies that migration `202610310007` rolls back without changing them, removes only that disposable conflict fixture, and applies `202610310007` again to verify that valid source links, channel mappings, posts and style examples survive consolidation. It then resets a clean database, applies every migration in order, lints the resulting schema and functions, and executes every SQL regression under `supabase/tests/`. The reconciliation SQL regression exercises RLS and real state transitions, including concurrent bootstrap calls, concurrent claim prevention and fencing of stale responses. It does not connect to the hosted project; deployment happens only after a migration reaches `main`. See [database migrations](database-migrations.md) for the local command and deployment configuration.

Managed-account bootstrap coverage applies the migration to a clean Postgres schema and exercises owner-scoped idempotent creation after an existing and partial bootstrap. `scripts/test-managed-account-bootstrap-concurrency.mjs` starts two authenticated `psql` sessions at once against the disposable local database and checks that they leave exactly three accounts; its connection URL is supplied through `SUPABASE_TEST_DATABASE_URL`. Migration reconciliation tests verify that legacy aliases retain account references and that unresolvable account, post or channel collisions stop before any data changes.

The iCalendar parser reads event `UID`, `SUMMARY`, `DESCRIPTION`, `LOCATION`, `URL`, and `DTSTART`. It relies on ical.js for RFC 5545 content-line folding and escaped text. Before ical.js normalizes a start value, the parser validates its original date/time components so impossible calendar dates and times are reported instead of silently shifted. UTC, embedded `VTIMEZONE`, IANA `TZID`, floating Madrid times, and date-only events are normalized to Madrid date/time. Malformed events produce per-event issues while valid events in the same calendar remain available, including when a DTSTART cannot be decoded. Feed fetching enforces its 2 MB byte limit while reading the response stream, cancels an oversized or failed stream, and incrementally decodes UTF-8 so multibyte characters split between chunks remain intact. Tests cover missing and inaccurate `Content-Length`, declared oversized responses, read failures, and allowed feeds. The parser does not fetch feeds, expand `RRULE` recurrences, or reconcile cancellation and date changes.

Focused proxy unit tests also verify that the public landing does not contact Supabase and that an unconfigured production workspace redirects to the login page. The browser uses the `Europe/Madrid` time zone. The test server binds to localhost port 3100 and receives empty Supabase settings to select demo mode.

## Run locally

```sh
npm ci
npm run test:unit
npm run test:coverage
npm run test:crap
npx playwright install chromium
npm run test:e2e
supabase db start
supabase db reset --local --no-seed
supabase db lint --local --fail-on error
```

CI installs Chromium and its system dependencies with `npx playwright install --with-deps chromium`. A failed run uploads the Playwright report and test results as a GitHub Actions artifact. The `Coverage (80%)` and `Database migrations` jobs are independent required checks for pull requests; a failure blocks merge even if the regular unit test job passes. The database commands require Docker and the Supabase CLI.

El descarte de borradores conserva la identidad del recordatorio y borra su contenido: `supabase/tests/discard_draft.sql` comprueba aislamiento de propietario, estados protegidos, imposibilidad de aprobar o enviar y protección frente a la regeneración. El CI ejecuta `scripts/test-discard-approval-race.mjs` con dos sesiones simultáneas y prueba ambos órdenes de aprobación y descarte. El E2E cubre la eliminación y la ausencia de la acción para una publicación programada.

Las pruebas de instrucciones por red cubren precedencia, validación, previsualización, generación inicial, sincronización de Luma y regeneración. `supabase/tests/account_network_prompts.sql` comprueba el aislamiento entre propietarios, las redes activadas y el restablecimiento de la voz heredada en Postgres local.

Los tests de Groq comprueban categorías seguras de error, el origen persistido y que los textos básicos permanecen en revisión en modo automático. Playwright verifica cómo se muestra el origen desconocido y el fallo de generación con datos simulados; no llama a Groq.

La extracción OpenGraph limita la lectura del cuerpo a 512.000 bytes y cancela respuestas que superan ese tamaño.

## Buffer destinations

The unit tests mock the Buffer directory, scheduling calls and queue responses. They cover complete and partial organization discovery, connected profile selection for Personal/LinkedIn, stale mappings, shared credentials, calendar consistency, rejected channels, concurrent claims, and paginated checks of the original destination after an uncertain result. Test credentials and posts exist only in fixtures.
