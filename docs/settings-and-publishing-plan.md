# Unified settings and reliable publishing

Proposal against `6c19104`. The screens, migration and recovery behavior below are proposed. No live post was inspected or retried.

## One place to configure publishing

Keep **Ajustes** in the sidebar. Route existing **Cuentas** shortcuts to **Ajustes → Cuentas y redes**. Keep the selected section, account and network in the URL so a failed post can link directly to its destination. Use the same three sections on mobile, with the account editor below the picker.

| Section | What belongs here |
| --- | --- |
| Publicación | Review or automatic mode, when it takes effect, a readiness summary with links to unresolved destinations, and service status |
| Cuentas y redes | Account defaults, network-specific prompts, Buffer identity and connection health, style example counts |
| Fuentes | Luma, Meetup and Substack sources, destination assignments, last sync, errors and manual sync |

Example with illustrative status and copy

```text
Ajustes
Publicación     Cuentas y redes     Fuentes

Cuenta     [ Personal ▾ ]                 [ Actualizar canales ]
Voz predeterminada     Cercano, curioso y directo.      [ Editar ]

LinkedIn · Revisar canal     X · Heredado     Bluesky · Personalizado

Personal / LinkedIn
Canal de Buffer     [ Seleccionar perfil ▾ ]    [ Verificar ]
Instrucciones       ( ) Usar voz de Personal   (•) Personalizar
┌─────────────────────────────────────────────────────────────┐
│ Escribe en primera persona. Abre con una experiencia breve. │
│ Termina con una pregunta dirigida a otros profesionales.    │
└─────────────────────────────────────────────────────────────┘
[ Ver instrucciones efectivas ]    [ Cancelar ] [ Guardar cambios ]
```

Show connection and prompt status separately for every network. Display organization, profile name and type in the picker. Keep unsaved values when a save fails, flag changes before switching accounts, and focus the inline error. Keep demo changes local. A single long settings form would reuse more markup but make eight destinations and their errors harder to scan.

## Delivery sequence

### 1. Recover the automatic-mode control

`settings-view.tsx` → `use-workspace.ts/changeMode` → `workspace-actions.ts/updatePublishingMode` writes the owner's `app_settings.publishing_mode`. It does not submit a post. The error indicates action lookup failed before the handler could respond. A stale tab after deployment is plausible. The production build and request logs are unverified.

- Compare a fresh session with a tab opened on build A and clicked after deploying B. Compare client and server deployment IDs, action manifest membership and routing logs. Check for mixed artifacts or cached HTML. Confirm the deployed revision includes the action.
- Prefer consistent build artifacts and version-aware routing where available. For self-hosted replicas check shared build output and key configuration. Use deployment IDs for navigation mismatch detection. A direct click in an already open tab still needs recovery.
- Handle missing actions at the client boundary before generic error formatting. Keep the last confirmed mode, stop pending UI, and offer **Recargar y comprobar el modo**. Warn about unsaved edits. Reload once on request, read persisted mode and require an explicit change if still needed. Never replay mutations. Test both directions, double clicks, ordinary save failures and demo mode.
- Alternative if deployment routing cannot be controlled or failures persist on fresh builds, move this setting to an authenticated, same-origin, owner-scoped PUT endpoint with strict mode validation. It avoids build-specific action IDs for this control but adds a second write contract and leaves other actions exposed.

[Next.js action errors](https://nextjs.org/docs/messages/failed-to-find-server-action) and [deployment IDs](https://nextjs.org/docs/app/api-reference/config/next-config-js/deploymentId)

### 2. Verify Buffer destinations before publishing

`post-publishing.ts` trusts a saved ID. Without one, `buffer-sync.ts/discoverBufferChannel` already searches all visible organizations for a unique network match. It only requests ID, name and service. Scheduled-post reads use the first organization. A stale mapping, different account credential or disconnected profile could explain the rejection. The error alone cannot distinguish them.

1. For the failed Personal LinkedIn post, check the deployed revision, owner/account mapping and the organizations visible to Findly's Personal credential. Compare the saved ID with the live profile and inspect the queue. Keep tokens server-side. The interactive Buffer connector can represent a different account.
2. Share one directory between settings, calendar, review and automatic dispatch. Query every accessible organization for id, name, service, type, serviceId, organizationId and isDisconnected. Scope caching to owner, credential and batch. Invalidate on refresh, remapping or rejection. Report partial discovery as unavailable.
3. Validate a saved ID against the intended network and connected identity. For Personal LinkedIn require a profile. For an unmapped destination auto-select only one compatible connected match within the intended account scope. Show the resolved identity. If the stored ID disappeared, suggest a replacement and require confirmation before changing the target. For several matches show a picker. For zero, guide reconnection. Never guess by display name or organization order.
4. Keep the atomic scheduling claim. On a definitive channel rejection refresh the directory and link **Revisar canal** to the affected pair. After correction, confirm the time is still valid and allow one explicit retry of the failed post. Reconcile uncertain outcomes with the queue before permitting retry. Never resubmit the batch.
5. The smaller alternative is to clear the bad ID after verifying the destination and rely on existing discovery. This may unblock one account but leaves stale mappings and ambiguous profiles unresolved.

[Buffer organization and channel queries](https://developers.buffer.com/guides/data-model.html) and [channel fields](https://developers.buffer.com/types/Channel.html)

### 3. Add network-specific system instructions

Keep `accounts.voice_prompt` as the account default. Create `account_network_prompts` with primary key (owner_id, account_id, network), composite account foreign key, owner row-level security, supported-network constraint, nonblank prompt and updated_at. Validate enabled networks on write. Do not attach prompts to optional channel rows, since clearing a channel deletes its mapping.

Resolve **network override → account default → built-in voice** once per destination. Selecting inheritance deletes only that override. For example, Personal/X can ask for one short observation while Personal/LinkedIn uses the longer example above. Changing either leaves Barcelona JUG/LinkedIn untouched.

Load overrides in bulk in `draft-repository.ts` and the workspace regeneration path. Share a pure resolver across `groq-workflow.ts` and `post-regeneration.ts`. In `llm-provider.ts`, replace the customizable voice portion of the system message and avoid conflicting generic tone defaults. Preserve factual, language, link, output and length requirements. Keep approved examples scoped by account, network and language. Preview the actual resolved instructions without sending a generation request. Existing drafts and scheduled posts stay unchanged.

### 4. Integrate and release

- Compose the existing account and source editors within `settings-view.tsx`. Update `workspace/page.tsx`, navigation, workspace types and save handlers together. Use explicit save and typed results. Link errors to the correct editor.
- Test missing, ambiguous, stale, disconnected and wrong-organization channels, API failures, batch deduplication and reconciliation with mocked Buffer. Assert zero mutations for unresolved destinations. Verify the same mapping appears in calendar and publishing.
- Test inheritance, reset, account isolation, cross-owner denial, initial generation, cron and regeneration. Run Playwright on desktop and mobile for deep links, keyboard controls, persistence and recovery. Use two production builds for the stale-tab test. No live publication is needed.
- Ship the publishing repairs independently. Apply the additive migration before deploying readers and editors. Roll back the UI and readers without dropping overrides. Run lint, unit, coverage, complexity, duplication, migrations, build and E2E checks. Update README, Buffer API docs (currently describe manual discovery), generation and testing guides with verified behavior.
