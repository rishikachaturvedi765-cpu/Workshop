export interface CachedPage {
  url: string;
  title: string;
  text: string;
  status: "ok" | "thin" | "failed";
  fetchedAt: number;
}

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const pageCache = new Map<string, { value: CachedPage; expiresAt: number }>();

export function getCachedPage(url: string): CachedPage | null {
  const entry = pageCache.get(url);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    pageCache.delete(url);
    return null;
  }
  return entry.value;
}

export function setCachedPage(url: string, value: CachedPage): void {
  // Only cache non-failed fetches so transient network errors can be retried.
  if (value.status === "failed") return;
  pageCache.set(url, {
    value,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}
