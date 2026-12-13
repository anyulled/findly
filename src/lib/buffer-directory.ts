import { logger } from "./logger";
import { managedAccount } from "./managed-accounts";
import type { SocialNetwork } from "./social-validation";

export interface BufferPostingScheduleDay {
  day: string;
  times: string[];
  paused: boolean;
}

export interface BufferChannelIdentity {
  id: string;
  name: string;
  network: SocialNetwork;
  type: string;
  serviceId: string;
  organizationId: string;
  organizationName: string;
  isDisconnected: boolean;
}

interface BufferDirectoryChannel {
  identity: BufferChannelIdentity;
  postingSchedule: BufferPostingScheduleDay[];
}

export interface BufferChannelMapping {
  account_id: string;
  network: string;
  buffer_channel_id: string;
  buffer_organization_id?: string | null;
  buffer_service_id?: string | null;
}

export interface BufferAccountScope {
  id: string;
  name: string;
  mappings: readonly BufferChannelMapping[];
  sharedCredential?: boolean;
  networks?: readonly SocialNetwork[];
}

export interface BufferDestination {
  status: "resolved" | "stale" | "disconnected" | "incompatible" | "ambiguous" | "missing";
  channel: BufferChannelIdentity | null;
  candidates: BufferChannelIdentity[];
  message: string | null;
}

export interface BufferAccountDirectory {
  destinations: Partial<Record<SocialNetwork, BufferDestination>>;
}

const BUFFER_API_URL = "https://api.buffer.com";
export const BUFFER_DIRECTORY_UNAVAILABLE = "No se pudieron consultar todos los canales de Buffer. Inténtalo de nuevo.";

export async function readBufferData<T>(
  apiKey: string,
  query: string,
  variables: Record<string, unknown> | undefined,
  fetchImpl: typeof fetch,
): Promise<T | null> {
  try {
    const response = await fetchImpl(BUFFER_API_URL, {
      method: "POST",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      logger.warn("Buffer GraphQL read rejected", { status: response.status });
      return null;
    }
    const body = await response.json() as { data?: T; errors?: unknown[] } | null;
    if (body?.errors?.length || !body?.data) {
      logger.warn("Buffer GraphQL read did not return complete data");
      return null;
    }
    return body.data;
  } catch {
    logger.warn("Buffer GraphQL read failed");
    return null;
  }
}

export function mapServiceToNetwork(service: string): SocialNetwork | null {
  const normalized = service.toLowerCase();
  if (normalized === "twitter" || normalized === "x") return "X";
  if (normalized === "linkedin") return "LinkedIn";
  if (normalized === "bluesky") return "Bluesky";
  return null;
}

interface BufferOrganization {
  id: string;
  name: string;
}

interface RawChannel {
  id: string;
  name: string;
  service: string;
  type: string;
  serviceId: string;
  organizationId: string;
  isDisconnected: boolean;
  postingSchedule: BufferPostingScheduleDay[];
}

async function readOrganizationChannels(apiKey: string, organization: BufferOrganization, fetchImpl: typeof fetch) {
  const result = await readBufferData<{ channels: RawChannel[] }>(
    apiKey,
    `query GetChannels($input: ChannelsInput!) {
      channels(input: $input) {
        id name service type serviceId organizationId isDisconnected
        postingSchedule { day times paused }
      }
    }`,
    { input: { organizationId: organization.id } },
    fetchImpl,
  );
  if (!Array.isArray(result?.channels)) throw new Error(BUFFER_DIRECTORY_UNAVAILABLE);
  const channels: BufferDirectoryChannel[] = [];
  for (const raw of result.channels) {
    if (!validChannel(raw, organization.id)) throw new Error(BUFFER_DIRECTORY_UNAVAILABLE);
    const network = mapServiceToNetwork(raw.service);
    if (!network) continue;
    const { id, name, type, serviceId, organizationId, isDisconnected, postingSchedule } = raw;
    channels.push({
      identity: { id, name, type, network, serviceId, organizationId, organizationName: organization.name, isDisconnected },
      postingSchedule,
    });
  }
  return channels;
}

function validChannel(raw: RawChannel | null, organizationId: string): raw is RawChannel {
  return Boolean(raw?.id && raw.serviceId && raw.type && raw.organizationId === organizationId
    && typeof raw.name === "string" && typeof raw.service === "string"
    && typeof raw.isDisconnected === "boolean" && Array.isArray(raw.postingSchedule));
}

async function readDirectory(apiKey: string, fetchImpl: typeof fetch): Promise<BufferDirectory> {
  const result = await readBufferData<{ account: { organizations: BufferOrganization[] } }>(
    apiKey,
    "query GetOrganizations { account { organizations { id name } } }",
    undefined,
    fetchImpl,
  );
  const organizations = result?.account?.organizations;
  if (!Array.isArray(organizations) || organizations.some((entry) => !entry?.id || typeof entry.name !== "string")) {
    throw new Error(BUFFER_DIRECTORY_UNAVAILABLE);
  }
  const channels = (await Promise.all(organizations.map((org) => readOrganizationChannels(apiKey, org, fetchImpl)))).flat();
  const byId = new Map<string, BufferDirectoryChannel>();
  for (const channel of channels) {
    if (byId.has(channel.identity.id)) throw new Error(BUFFER_DIRECTORY_UNAVAILABLE);
    byId.set(channel.identity.id, channel);
  }
  return { channels, byId };
}

export interface BufferDirectory {
  channels: BufferDirectoryChannel[];
  byId: ReadonlyMap<string, BufferDirectoryChannel>;
}

/** Each instance belongs to one owner and one request or publishing batch. */
export class BufferDirectoryBatch {
  private readonly reads = new Map<string, Promise<BufferDirectory>>();

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  read(apiKey: string, refresh = false): Promise<BufferDirectory> {
    const key = apiKey.trim();
    const previous = this.reads.get(key);
    if (previous && !refresh) return previous;
    const pending = readDirectory(key, this.fetchImpl).catch((error: unknown) => {
      if (this.reads.get(key) === pending) this.reads.delete(key);
      throw error;
    });
    this.reads.set(key, pending);
    return pending;
  }
}

function compatibleWithAccount(channel: BufferChannelIdentity, accountName: string, network: SocialNetwork) {
  return channel.network === network
    && (managedAccount(accountName)?.key !== "personal" || network !== "LinkedIn" || channel.type === "profile");
}

function sameIdentity(channel: BufferChannelIdentity, mapping: BufferChannelMapping) {
  return (!mapping.buffer_organization_id || mapping.buffer_organization_id === channel.organizationId)
    && (!mapping.buffer_service_id || mapping.buffer_service_id === channel.serviceId);
}

function checkSavedChannel(
  saved: BufferChannelMapping,
  channel: BufferChannelIdentity | null,
  candidates: BufferChannelIdentity[],
): BufferDestination {
  if (!channel || !sameIdentity(channel, saved)) {
    return { status: "stale", channel, candidates, message: "El canal guardado ya no coincide con la identidad verificada. Confirma el destino antes de volver a publicar." };
  }
  if (channel.isDisconnected) {
    return { status: "disconnected", channel, candidates, message: "El canal guardado está desconectado. Reconéctalo en Buffer o selecciona otro destino." };
  }
  if (!candidates.some(({ id }) => id === channel.id)) {
    return { status: "incompatible", channel, candidates, message: "El canal guardado no es compatible con esta cuenta y red. Selecciona un destino válido." };
  }
  return { status: "resolved", channel, candidates, message: null };
}

export function resolveBufferDestination(
  directory: BufferDirectory,
  scope: BufferAccountScope,
  network: SocialNetwork,
): BufferDestination {
  const usedByOtherAccounts = new Set(scope.mappings
    .filter((mapping) => mapping.account_id !== scope.id)
    .map((mapping) => mapping.buffer_channel_id));
  const candidates = directory.channels.map(({ identity }) => identity).filter((channel) =>
    compatibleWithAccount(channel, scope.name, network) && !channel.isDisconnected && !usedByOtherAccounts.has(channel.id)
  );
  const saved = scope.mappings.find((mapping) => mapping.account_id === scope.id && mapping.network === network);
  if (saved) return checkSavedChannel(saved, directory.byId.get(saved.buffer_channel_id)?.identity ?? null, candidates);
  if (candidates.length === 0) {
    return { status: "missing", channel: null, candidates, message: `Conecta un canal compatible de ${network} en Buffer para esta cuenta.` };
  }
  if (candidates.length === 1 && !scope.sharedCredential) {
    return { status: "resolved", channel: candidates[0], candidates, message: null };
  }
  return { status: "ambiguous", channel: null, candidates, message: "Selecciona un canal de Buffer para confirmar el destino de esta cuenta." };
}
