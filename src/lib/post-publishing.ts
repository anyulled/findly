import {
  BufferApiError,
  BufferClient,
  BufferUncertainResultError,
  type ScheduleBufferPostInput,
  type ScheduleBufferPostResult,
} from "@/lib/buffer";
import type { SocialNetwork } from "@/lib/social-validation";
import { validatePost } from "@/lib/social-validation";
import { BufferDirectoryBatch, resolveBufferDestination, type BufferChannelIdentity } from "@/lib/buffer-directory";
import { loadBufferAccount } from "@/lib/buffer-destinations";
import { logger } from "@/lib/logger";
import { isSubstackUrl, unpackLocationAndImage } from "@/lib/substack";
import { fetchOpenGraphImage } from "@/lib/opengraph";

type DatabaseError = { message: string };
type DatabaseResult<T> = { data: T | null; error: DatabaseError | null };

export interface PostToSchedule {
  id: string;
  attempt_id: string;
  account_id: string;
  network: string;
  due_at: string;
  content: string;
}

export interface PostContext {
  eventUrl?: string | null;
  imageUrl?: string | null;
  customScheduled?: boolean;
}

export interface PostPublishingRepository {
  claim(postId: string, retry: boolean): Promise<PostToSchedule | null>;
  destination(accountId: string, network: SocialNetwork): Promise<{ channel: BufferChannelIdentity; apiKey: string }>;
  recordTarget(post: PostToSchedule, channel: BufferChannelIdentity, dueAt?: string): Promise<void>;
  refreshDestination?(apiKey: string): Promise<void>;
  postContext?(postId: string): Promise<PostContext | null>;
  markScheduled(postId: string, attemptId: string, bufferPostId: string): Promise<void>;
  markFailure(postId: string, attemptId: string, message: string, needsReconciliation: boolean): Promise<void>;
}

export type PostPublishingOutcome =
  | { kind: "scheduled"; bufferPostId: string }
  | { kind: "failed"; message: string; channelNeedsReview?: boolean }
  | { kind: "needs_reconciliation"; message: string }
  | { kind: "not_claimed" };

type SupabasePublisherClient = {
  from(table: "posts"): {
    select(columns: "event_id" | "event_id,custom_scheduled"): {
      eq(column: string, value: string): {
        eq(column: string, value: string): { maybeSingle(): PromiseLike<DatabaseResult<{ event_id: string | null; custom_scheduled?: boolean }>> };
      };
    };
  };
  from(table: "events"): {
    select(columns: "event_url,location"): {
      eq(column: string, value: string): {
        eq(column: string, value: string): { maybeSingle(): PromiseLike<DatabaseResult<{ event_url: string | null; location: string }>> };
      };
    };
  };
  rpc(name: string, args: Record<string, unknown>): {
    maybeSingle(): PromiseLike<DatabaseResult<PostToSchedule>>;
    then<TResult1 = DatabaseResult<null>, TResult2 = never>(
      onfulfilled?: ((value: DatabaseResult<null>) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ): PromiseLike<TResult1 | TResult2>;
  };
};

function networkFromDatabase(value: string): SocialNetwork | null {
  return value === "LinkedIn" || value === "X" || value === "Bluesky" ? value : null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 500);
  return "No se pudo confirmar el resultado de Buffer.";
}

function isUncertain(error: unknown): boolean {
  return error instanceof BufferUncertainResultError ||
    (error instanceof BufferApiError && error.outcome === "unknown");
}

const CHANNEL_REVIEW_PREFIX = "Revisar canal de Buffer. ";

export function bufferChannelNeedsReview(error: string | null | undefined): boolean {
  return Boolean(error?.startsWith(CHANNEL_REVIEW_PREFIX) || (error && isChannelRejection(undefined, error)));
}

function isChannelRejection(code: string | undefined, message: string): boolean {
  return code === "ChannelReconnectRequired" || /\bchannel\b.*\b(not found|disconnect(?:ed)?|not connected|does not exist|not accessible|rejected)\b/i.test(message);
}

export class SupabasePostPublishingRepository implements PostPublishingRepository {
  private readonly directory: BufferDirectoryBatch;

  constructor(
    private readonly supabase: SupabasePublisherClient,
    private readonly ownerId: string,
    private readonly fetchImpl?: typeof fetch,
  ) {
    this.directory = new BufferDirectoryBatch(fetchImpl);
  }

  async claim(postId: string, retry: boolean): Promise<PostToSchedule | null> {
    const { data, error } = await this.supabase.rpc("claim_post_for_buffer_dispatch", {
      p_post_id: postId,
      p_owner_id: this.ownerId,
      p_retry: retry,
    }).maybeSingle();
    if (error) throw new Error(`No se pudo reservar la publicación: ${error.message}`);
    return data;
  }

  async destination(accountId: string, network: SocialNetwork) {
    const { apiKey, scope, networks } = await loadBufferAccount(this.supabase, this.ownerId, accountId);
    if (!apiKey) throw new Error("Falta configurar la credencial de Buffer para esta cuenta.");
    if (!networks.includes(network)) throw new Error("Esta red no está habilitada para la cuenta.");
    const directory = await this.directory.read(apiKey);
    const destination = resolveBufferDestination(directory, scope, network);
    if (destination.status !== "resolved" || !destination.channel) throw new Error(destination.message ?? "No se encontró un canal compatible.");
    return { channel: destination.channel, apiKey };
  }

  async refreshDestination(apiKey: string): Promise<void> {
    await this.directory.read(apiKey, true);
  }

  async recordTarget(post: PostToSchedule, channel: BufferChannelIdentity, dueAt?: string): Promise<void> {
    const { error } = await this.supabase.rpc("record_buffer_dispatch_target", {
      p_post_id: post.id,
      p_owner_id: this.ownerId,
      p_attempt_id: post.attempt_id,
      p_channel_id: channel.id,
      p_organization_id: channel.organizationId,
      p_due_at: dueAt ?? null,
    });
    if (error) throw new Error("No se pudo registrar el destino de Buffer para esta publicación.");
  }

  async postContext(postId: string): Promise<PostContext | null> {
    const postQuery = (this.supabase as Partial<SupabasePublisherClient>).from?.("posts");
    if (!postQuery) return null;
    const { data: postRow } = await postQuery.select("event_id,custom_scheduled")
      .eq("owner_id", this.ownerId).eq("id", postId).maybeSingle();
    if (!postRow?.event_id) return null;
    const eventQuery = (this.supabase as Partial<SupabasePublisherClient>).from?.("events");
    if (!eventQuery) return null;
    const { data: eventRow } = await eventQuery.select("event_url,location")
      .eq("owner_id", this.ownerId).eq("id", postRow.event_id).maybeSingle();
    if (!eventRow) return null;
    const unpacked = unpackLocationAndImage(eventRow.location);
    const resolvedImage = unpacked.imageUrl ?? (await fetchOpenGraphImage(eventRow.event_url, this.fetchImpl));
    return {
      eventUrl: eventRow.event_url,
      imageUrl: resolvedImage ?? null,
      customScheduled: Boolean(postRow && "custom_scheduled" in postRow && postRow.custom_scheduled),
    };
  }

  async markScheduled(postId: string, attemptId: string, bufferPostId: string): Promise<void> {
    const { error } = await this.supabase.rpc("mark_post_scheduled", {
      p_post_id: postId,
      p_buffer_post_id: bufferPostId,
      p_attempt_id: attemptId,
      p_owner_id: this.ownerId,
    });
    if (error) throw new Error(`Buffer aceptó la publicación, pero no se pudo guardar su ID: ${error.message}`);
  }

  async markFailure(postId: string, attemptId: string, message: string, needsReconciliation: boolean): Promise<void> {
    const { error } = await this.supabase.rpc("mark_post_scheduling_failure", {
      p_post_id: postId,
      p_error: message,
      p_attempt_id: attemptId,
      p_needs_reconciliation: needsReconciliation,
      p_owner_id: this.ownerId,
    });
    if (error) throw new Error(`No se pudo guardar el resultado de Buffer: ${error.message}`);
  }
}

function buildSchedulePayload(
  post: PostToSchedule,
  channelId: string,
  context: PostContext | null,
): { ok: true; input: ScheduleBufferPostInput } | { ok: false; message: string } {
  const useQueueSlot = isSubstackUrl(context?.eventUrl) && !context?.customScheduled;
  const dueAt = new Date(post.due_at);
  if (!useQueueSlot) {
    if (!Number.isFinite(dueAt.getTime())) {
      return { ok: false, message: "La fecha de publicación guardada no es válida." };
    }
    if (dueAt.getTime() <= Date.now()) {
      return { ok: false, message: "La hora programada en Europe/Madrid ya pasó; esta publicación no se enviará." };
    }
  }
  return {
    ok: true,
    input: {
      channelId,
      text: post.content,
      ...(useQueueSlot ? { mode: "addToQueue" as const } : { dueAt: dueAt.toISOString() }),
      ...(context?.imageUrl ? { imageUrl: context.imageUrl } : {}),
    },
  };
}

async function markChannelRejection(
  post: PostToSchedule,
  repository: PostPublishingRepository,
  apiKey: string,
): Promise<PostPublishingOutcome> {
  const message = CHANNEL_REVIEW_PREFIX + "Buffer rechazó el canal de destino. Verifica la conexión y la identidad en Ajustes.";
  try {
    await repository.refreshDestination?.(apiKey);
  } catch {
    logger.warn("Could not refresh the Buffer directory after a channel rejection", { postId: post.id });
  }
  await repository.markFailure(post.id, post.attempt_id, message, false);
  return { kind: "failed", message, channelNeedsReview: true };
}

async function dispatchClaimedPostToBuffer(
  client: BufferClient,
  post: PostToSchedule,
  payload: { ok: true; input: ScheduleBufferPostInput },
  repository: PostPublishingRepository,
  apiKey: string,
): Promise<PostPublishingOutcome> {
  let result: ScheduleBufferPostResult;
  try {
    result = await client.schedulePost(payload.input);
  } catch (error) {
    const message = errorMessage(error);
    const needsReconciliation = isUncertain(error);
    if (!needsReconciliation && error instanceof BufferApiError && isChannelRejection(error.code, message)) {
      return markChannelRejection(post, repository, apiKey);
    }
    await repository.markFailure(post.id, post.attempt_id, message, needsReconciliation);
    return { kind: needsReconciliation ? "needs_reconciliation" : "failed", message };
  }
  if (result.kind === "rejected") {
    if (isChannelRejection(result.error.type, result.error.message)) return markChannelRejection(post, repository, apiKey);
    await repository.markFailure(post.id, post.attempt_id, result.error.message, false);
    return { kind: "failed", message: result.error.message };
  }

  try {
    await repository.markScheduled(post.id, post.attempt_id, result.post.id);
  } catch (error) {
    const message = `Buffer confirmó el envío, pero Findly no pudo guardar su ID: ${errorMessage(error)}`;
    await repository.markFailure(post.id, post.attempt_id, message, true);
    return { kind: "needs_reconciliation", message };
  }
  return { kind: "scheduled", bufferPostId: result.post.id };
}

async function failClaim(
  post: PostToSchedule,
  repository: PostPublishingRepository,
  message: string,
): Promise<Extract<PostPublishingOutcome, { kind: "failed" }>> {
  await repository.markFailure(post.id, post.attempt_id, message, false);
  return { kind: "failed", message };
}

async function prepareDispatch(
  post: PostToSchedule,
  repository: PostPublishingRepository,
  network: SocialNetwork,
) {
  let destination: Awaited<ReturnType<PostPublishingRepository["destination"]>>;
  try {
    destination = await repository.destination(post.account_id, network);
  } catch (error) {
    const failure = await failClaim(post, repository, CHANNEL_REVIEW_PREFIX + errorMessage(error));
    return { outcome: { ...failure, channelNeedsReview: true } };
  }
  const context = await repository.postContext?.(post.id).catch(() => {
    logger.warn("Unable to load scheduling context for a Buffer post", { postId: post.id });
    return null;
  }) ?? null;
  const payload = buildSchedulePayload(post, destination.channel.id, context);
  if (!payload.ok) return { outcome: await failClaim(post, repository, payload.message) };
  return { ...destination, payload };
}

export async function schedulePostWithBuffer(
  postId: string,
  repository: PostPublishingRepository,
  createClient: (apiKey: string) => BufferClient,
  retry = false,
): Promise<PostPublishingOutcome> {
  const post = await repository.claim(postId, retry);
  if (!post) return { kind: "not_claimed" };
  const network = networkFromDatabase(post.network);
  if (!network) return failClaim(post, repository, "La red de la publicación no está admitida por Buffer.");
  const validation = validatePost(network, post.content);
  if (!validation.valid) return failClaim(post, repository, validation.message);

  const dispatch = await prepareDispatch(post, repository, network);
  if (dispatch.outcome) return dispatch.outcome;
  let client: BufferClient;
  try {
    client = createClient(dispatch.apiKey);
    await repository.recordTarget(post, dispatch.channel, dispatch.payload.input.dueAt);
  } catch (error) {
    return failClaim(post, repository, errorMessage(error));
  }

  return dispatchClaimedPostToBuffer(client, post, dispatch.payload, repository, dispatch.apiKey);
}

export function createSupabasePostScheduler(supabase: unknown, ownerId: string, fetchImpl?: typeof fetch) {
  const repository = new SupabasePostPublishingRepository(supabase as SupabasePublisherClient, ownerId, fetchImpl);
  return (postId: string, retry = false) => schedulePostWithBuffer(postId, repository,
    (apiKey) => new BufferClient({ apiKey, fetchImpl }), retry);
}

export async function schedulePostWithSupabase(
  postId: string,
  supabase: unknown,
  ownerId: string,
  fetchImpl?: typeof fetch,
): Promise<PostPublishingOutcome> {
  return createSupabasePostScheduler(supabase, ownerId, fetchImpl)(postId);
}

export function retryPostWithSupabase(postId: string, supabase: unknown, ownerId: string, fetchImpl?: typeof fetch) {
  return createSupabasePostScheduler(supabase, ownerId, fetchImpl)(postId, true);
}

export async function approveAndSchedulePost(
  postId: string,
  content: string,
  supabase: unknown,
  ownerId: string,
  fetchImpl?: typeof fetch,
): Promise<PostPublishingOutcome> {
  const database = supabase as SupabasePublisherClient;
  const { error } = await database.rpc("approve_post", {
    p_post_id: postId,
    p_content: content,
  });
  if (error) throw new Error(`No se pudo aprobar la publicación: ${error.message}`);
  return schedulePostWithSupabase(postId, database, ownerId, fetchImpl);
}
