import { BufferDirectoryBatch, readBufferData } from "./buffer-directory";

export interface BufferQueuePost {
  id: string;
  text: string;
  dueAt: string | null;
  channelId: string;
  status: string;
}

interface QueuePage {
  posts: {
    edges: Array<{ node: BufferQueuePost }>;
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

interface QueueFilter {
  channelIds: string[];
  status?: string[];
  createdAt?: { start: string };
}

const BUFFER_QUEUE_UNAVAILABLE = "No se pudo comprobar la cola de Buffer. Inténtalo de nuevo.";

async function readQueuePage(
  apiKey: string,
  organizationId: string,
  filter: QueueFilter,
  after: string | null,
  fetchImpl: typeof fetch,
) {
  const data: QueuePage | null = await readBufferData<QueuePage>(
    apiKey,
    `query GetBufferQueue($input: PostsInput!, $after: String) {
      posts(first: 50, after: $after, input: $input) {
        pageInfo { hasNextPage endCursor }
        edges { node { id text dueAt channelId status } }
      }
    }`,
    { input: { organizationId, filter }, after },
    fetchImpl,
  );
  if (!data?.posts?.pageInfo || !Array.isArray(data.posts.edges)) throw new Error(BUFFER_QUEUE_UNAVAILABLE);
  const { edges, pageInfo } = data.posts;
  return { nodes: edges.map(({ node }) => verifyQueuePost(node, filter.channelIds)), pageInfo };
}

function verifyQueuePost(node: BufferQueuePost, channelIds: string[]): BufferQueuePost {
  if (!node?.id || typeof node.text !== "string" || !channelIds.includes(node.channelId)) {
    throw new Error(BUFFER_QUEUE_UNAVAILABLE);
  }
  return node;
}

export async function readBufferQueue(
  apiKey: string,
  organizationId: string,
  filter: QueueFilter,
  fetchImpl: typeof fetch = fetch,
  pageLimit = 20,
): Promise<BufferQueuePost[]> {
  const posts: BufferQueuePost[] = [];
  const cursors = new Set<string>();
  let after: string | null = null;
  for (let page = 0; page < pageLimit; page++) {
    const { nodes, pageInfo } = await readQueuePage(apiKey, organizationId, filter, after, fetchImpl);
    posts.push(...nodes);
    const { hasNextPage, endCursor }: QueuePage["posts"]["pageInfo"] = pageInfo;
    if (hasNextPage === false) return posts;
    if (!endCursor || cursors.has(endCursor)) break;
    cursors.add(endCursor);
    after = endCursor;
  }
  throw new Error(BUFFER_QUEUE_UNAVAILABLE);
}

export interface BufferDispatchTarget {
  scheduling_buffer_channel_id: string | null;
  scheduling_buffer_organization_id: string | null;
  scheduling_buffer_due_at: string | null;
  scheduling_buffer_started_at: string | null;
}

async function readDispatchQueue(apiKey: string, target: BufferDispatchTarget, fetchImpl: typeof fetch) {
  const { scheduling_buffer_channel_id: channelId, scheduling_buffer_organization_id: organizationId } = target;
  if (!target.scheduling_buffer_started_at) return null;
  if (!channelId || !organizationId) throw new Error(BUFFER_QUEUE_UNAVAILABLE);
  const directory = await new BufferDirectoryBatch(fetchImpl).read(apiKey);
  if (directory.byId.get(channelId)?.identity.organizationId !== organizationId) {
    // An empty result for a deleted channel cannot prove that a send failed.
    throw new Error(BUFFER_QUEUE_UNAVAILABLE);
  }
  // Include a small overlap so clock skew between Buffer and Supabase cannot
  // hide a recently created post from the operator.
  const start = new Date(Date.parse(target.scheduling_buffer_started_at) - 60_000).toISOString();
  return readBufferQueue(apiKey, organizationId, { channelIds: [channelId], createdAt: { start } }, fetchImpl);
}

function normalizedText(content: string): string {
  return content.replaceAll("\r\n", "\n").trim();
}

export async function findBufferDispatchMatches(
  apiKey: string,
  target: BufferDispatchTarget,
  content: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Array<{ id: string; exact: boolean }> | null> {
  const posts = await readDispatchQueue(apiKey, target, fetchImpl);
  if (!posts) return null;
  const normalized = normalizedText(content);
  const dueAt = target.scheduling_buffer_due_at;
  return posts.flatMap((post) => {
    const sameText = normalizedText(post.text) === normalized;
    const sameTime = Boolean(dueAt && post.dueAt && Date.parse(post.dueAt) === Date.parse(dueAt));
    return sameText || sameTime ? [{ id: post.id, exact: sameText && (!dueAt || !post.dueAt || sameTime) }] : [];
  });
}
