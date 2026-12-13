# Buffer API adapter

## Research and scope

Buffer's current API is GraphQL at `https://api.buffer.com`. A scheduled post is created with one `channelId`, `schedulingType: automatic`, `mode: customScheduled`, and a `dueAt` ISO 8601 instant in UTC ([scheduled post example](https://developers.buffer.com/examples/create-scheduled-post.html), [scheduling guide](https://developers.buffer.com/guides/posts-and-scheduling.html)). The GraphQL payload is a typed union: `PostActionSuccess` on success or `MutationError` on a handled mutation failure. API-level errors may also appear in the top-level `errors` array ([error-handling guide](https://developers.buffer.com/guides/error-handling.html)).

The adapter in `src/lib/buffer.ts` sends one mutation for one channel and never retries automatically. It accepts an API key from its caller and does not read environment variables, so callers must keep it server-side. The dashboard keeps a separate destination per account and network. Review, automatic dispatch, the calendar, and draft slot suggestions use the same directory. It reads all organizations visible to the account credential and requires a complete response before using any candidate. The owner can verify a destination from **Ajustes → Cuentas y redes**, including the profile or page name, organization and connection status. [Buffer organization model](https://developers.buffer.com/guides/data-model.html), [Buffer channel fields](https://developers.buffer.com/types/Channel.html)

A saved destination must be connected and use the correct service. Personal/LinkedIn requires a profile. Verified selections pin the organization and external identity alongside the Buffer channel ID. Legacy IDs are checked against the live directory and become pinned when explicitly saved. A missing, disconnected or changed saved mapping requires owner confirmation before any replacement is used. Without a mapping, a single compatible channel can resolve automatically under a dedicated credential. Shared credentials require explicit selection. The directory is reused within an owner request or dispatch batch and read again on a settings refresh or definitive channel rejection.

The publisher converts the persisted due date to UTC, checks network limits and a future custom time before sending, and records the exact channel and organization before the Buffer call. A confirmed success stores Buffer’s post ID.

## Outcomes and safe retry behavior

- `kind: "scheduled"` includes Buffer's post ID and the returned text/time. A GraphQL warning can accompany a successful post; inspect `warnings`, but do not create the post again.
- `kind: "rejected"` means Buffer returned a typed `MutationError`; fix the input or channel before submitting again.
- `BufferApiError` represents an API-level GraphQL or HTTP error. Its `outcome` is `rejected` for a known rejection and `unknown` if Buffer returns an unfamiliar or system failure code without a mutation result.
- `BufferUncertainResultError` means the request may have reached Buffer but the client did not receive a reliable mutation result. Its `retryDisposition` is `reconcile_before_retry`; callers must first inspect the Buffer channel queue using persisted correlation data.
- `BufferInputError` and `BufferConfigurationError` happen before any network request.

Transport failures, timeouts, unreadable responses, server failures, and unrecognizable mutation results are treated conservatively as uncertain. The client provides no retry loop or idempotency key because Buffer's `createPost` mutation does not document one.

The persistence workflow atomically claims each approved dispatch. A worker only claims an approved post and an explicit retry only claims a failed post. A definitive channel rejection is stored as failed and links the owner to the affected account and network. Resubmission is a separate action on that post after correction. Each new claim checks the current destination and schedule again.

Findly checks the original Buffer organization and channel across queue pages after an uncertain result and can validate the ID the owner enters. If the owner confirms the post is missing, the original channel must still be visible and a fresh queue read must find no possible match before the post becomes eligible for explicit retry. An unavailable or incomplete queue keeps the post pending. Attempts made before target snapshots were added retain the manual reconciliation workflow. A process crash can leave a claim in progress. The owner can resolve a confirmed match, and absence cannot release an active claim. The cron worker only lists and claims approved posts and never resubmits a batch after a rejection. [Buffer guidance on uncertain writes](https://developers.buffer.com/guides/efficient-api-usage.html)

Review approval first atomically saves the final text as the account/network/language style example, then schedules that single post. In global automatic mode, newly generated posts are claimed and scheduled immediately without adding style examples. Demo mode never contacts Buffer. `published` is not set by this integration.

## Example

```ts
const client = new BufferClient({ apiKey: process.env.BUFFER_API_KEY_PERSONAL ?? "" });
const result = await client.schedulePost({
  channelId: "channel-id-from-buffer",
  text: "Join us next week!",
  dueAt: "2026-11-07T12:00:00.000Z",
});

if (result.kind === "scheduled") {
  // Persist result.post.id before treating the post as fully reconciled.
} else {
  // Surface result.error.type/message for correction; do not retry unchanged.
}
```

Use this module only from server-side code. The application requires one server-only key per managed account: `BUFFER_API_KEY_PERSONAL`, `BUFFER_API_KEY_BARCELONA_JUG`, and `BUFFER_API_KEY_SOFTWARE_CRAFTERS_BARCELONA`, and an explicit mapping wherever automatic discovery cannot determine a single destination. Keys are selected by the post account and kept server-side. Reconcile an uncertain post from its detail before taking further action.

## Verification and limits

The GraphQL client and persisted approval/automatic workflows are covered by unit tests with mocked Buffer fetches and mocked Supabase RPCs. This verifies request construction, multi-organization discovery, account isolation, stale and disconnected mappings, UTC scheduling, confirmed-ID persistence, rejection handling, concurrent claims, and original-channel reconciliation. Live Buffer permissions and social network publication require separate verification.
