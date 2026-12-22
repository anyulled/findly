import { formatMadridDateTime } from "./madrid-time";

const MAX_FEED_BYTES = 2_000_000;
const FEED_TIMEOUT_MS = 10_000;

const PRIVATE_HOST_PATTERN =
  /^(?:localhost|.*\.localhost|.*\.local|::1|127\..*|10\..*|192\.168\..*|169\.254\..*|172\.(?:1[6-9]|2\d|3[01])\..*)$/iu;

export type UrlNormalizer = (parsed: URL) => URL;

/** Reads a streaming HTTP response body up to `MAX_FEED_BYTES`. */
export async function readLimitedFeedBody(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let byteLength = 0;
  let body = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > MAX_FEED_BYTES) throw new Error("Feed is too large");
      body += decoder.decode(value, { stream: true });
    }
    return body + decoder.decode();
  } catch (error) {
    try {
      await reader.cancel(error);
    } catch {
      /* Preserve the original read or size error. */
    }
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/** Validates that a feed URL uses public HTTPS and applies optional provider normalization. */
export function resolvePublicFeedUrl(url: string, normalizeUrl?: UrlNormalizer): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid feed URL");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new Error("Feed URL must use HTTPS");
  }
  if (PRIVATE_HOST_PATTERN.test(parsed.hostname)) {
    throw new Error("Private feed host is not allowed");
  }
  return normalizeUrl ? normalizeUrl(parsed) : parsed;
}

/** Fetches a public HTTPS feed without redirects and returns both the resolved URL and raw body. */
export async function fetchPublicFeedWithUrl(
  url: string,
  normalizeUrl?: UrlNormalizer,
): Promise<{ targetUrl: URL; rawBody: string }> {
  const targetUrl = resolvePublicFeedUrl(url, normalizeUrl);
  const response = await fetch(targetUrl, {
    method: "GET",
    redirect: "error",
    signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
    headers: {
      accept: "text/calendar, application/json, application/rss+xml, application/xml, text/xml, text/plain;q=0.9",
    },
  });
  if (!response.ok) throw new Error("Feed request failed");
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_FEED_BYTES) {
    try {
      await response.body?.cancel();
    } catch {
      /* Preserve the size rejection. */
    }
    throw new Error("Feed is too large");
  }
  const rawBody = await readLimitedFeedBody(response);
  return { targetUrl, rawBody };
}

/** Fetches a public HTTPS feed safely and returns its text content. */
export async function fetchPublicFeed(url: string, normalizeUrl?: UrlNormalizer): Promise<string> {
  const { rawBody } = await fetchPublicFeedWithUrl(url, normalizeUrl);
  return rawBody;
}

/** Keeps only events whose Europe/Madrid date is strictly after `todayMadridDate`. */
export function filterUpcomingEvents<T extends { starts_at: string }>(
  rows: readonly T[],
  todayMadridDate: string,
): T[] {
  return rows.filter((row) => formatMadridDateTime(row.starts_at).date > todayMadridDate);
}
