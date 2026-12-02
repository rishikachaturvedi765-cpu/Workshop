import { getCachedPage, setCachedPage, type CachedPage } from "@/lib/cache";
import { FriendlyApiError } from "@/lib/errors";
import { createLimiter } from "@/lib/limiter";

const SEARCH_ENDPOINT = "https://api.search.tinyfish.ai";
const FETCH_ENDPOINT = "https://api.fetch.tinyfish.ai";

const SEARCH_TIMEOUT_MS = 15_000;
const FETCH_TIMEOUT_MS = 150_000;
const RETRY_DELAY_MS = 3_000;

// Shared concurrency limiter: max 4 parallel TinyFish API calls.
const tinyfishLimiter = createLimiter(4);

let hasLoggedRawSearchResponse = false;

export interface TinyFishSearchResultItem {
  position?: number;
  title: string;
  snippet: string;
  url: string;
  site_name?: string;
  date?: string;
}

export interface TinyFishSearchResponse {
  query?: string;
  results?: TinyFishSearchResultItem[];
  total_results?: number;
  page?: number;
}

export interface TinyFishSearchParams {
  query: string;
  location?: string;
  language?: string;
  after_date?: string;
  include_domains?: string[];
  exclude_domains?: string[];
  purpose?: string;
}

function getTinyFishApiKey(): string {
  const key = process.env.TINYFISH_API_KEY?.trim();
  if (!key) {
    throw new FriendlyApiError(401, "Your API key looks wrong");
  }
  return key;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mapTinyFishHttpError(status: number, bodyText: string): FriendlyApiError {
  if (status === 401 || status === 403) {
    return new FriendlyApiError(status, "Your API key looks wrong", bodyText);
  }
  if (status === 429) {
    return new FriendlyApiError(429, "Too many requests, wait a minute", bodyText);
  }
  if (status === 402) {
    return new FriendlyApiError(402, "Daily free limit reached", bodyText);
  }
  return new FriendlyApiError(status, "Couldn't reach TinyFish", bodyText);
}

async function callTinyFishWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const apiKey = getTinyFishApiKey();

  const executeOnce = async (): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        ...init,
        headers: {
          ...init.headers,
          "X-API-Key": apiKey,
        },
        signal: controller.signal,
      });
    } catch (err) {
      throw new FriendlyApiError(503, "Couldn't reach TinyFish", err);
    } finally {
      clearTimeout(timer);
    }
  };

  let res = await executeOnce();
  if (res.status === 429) {
    console.warn("[TinyFish] Hit 429 rate limit; retrying once after 3s...");
    await sleep(RETRY_DELAY_MS);
    res = await executeOnce();
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw mapTinyFishHttpError(res.status, text);
  }

  return res;
}

export async function searchTinyFish(
  params: TinyFishSearchParams
): Promise<TinyFishSearchResultItem[]> {
  return tinyfishLimiter(async () => {
    const url = new URL(SEARCH_ENDPOINT);
    url.searchParams.set("query", params.query);
    url.searchParams.set("location", params.location ?? "IN");
    url.searchParams.set("language", params.language ?? "en");

    if (params.after_date) {
      url.searchParams.set("after_date", params.after_date);
    }
    if (params.include_domains && params.include_domains.length > 0) {
      url.searchParams.set("include_domains", params.include_domains.join(","));
    }
    if (params.exclude_domains && params.exclude_domains.length > 0) {
      url.searchParams.set("exclude_domains", params.exclude_domains.join(","));
    }
    if (params.purpose) {
      url.searchParams.set("purpose", params.purpose);
    }

    const res = await callTinyFishWithRetry(
      url.toString(),
      { method: "GET" },
      SEARCH_TIMEOUT_MS
    );

    const data = (await res.json()) as TinyFishSearchResponse;

    if (!hasLoggedRawSearchResponse) {
      hasLoggedRawSearchResponse = true;
      console.log(
        "[TinyFish Search] Raw response of first call:",
        JSON.stringify(data, null, 2)
      );
    }

    return Array.isArray(data.results) ? data.results : [];
  });
}

interface RawFetchResultItem {
  url: string;
  final_url?: string;
  title?: string | null;
  text?: string;
}

interface RawFetchErrorItem {
  url?: string;
  error?: string;
  message?: string;
}

interface RawFetchResponse {
  results?: RawFetchResultItem[];
  errors?: RawFetchErrorItem[];
}

export async function fetchTinyFishUrls(
  urls: string[],
  options?: { useCache?: boolean; purpose?: string }
): Promise<Map<string, CachedPage>> {
  const useCache = options?.useCache ?? true;
  const output = new Map<string, CachedPage>();
  const toFetch: string[] = [];

  for (const rawUrl of urls) {
    if (useCache) {
      const cached = getCachedPage(rawUrl);
      if (cached) {
        output.set(rawUrl, cached);
        continue;
      }
    }
    if (!toFetch.includes(rawUrl)) {
      toFetch.push(rawUrl);
    }
  }

  if (toFetch.length === 0) {
    return output;
  }

  // Batch into groups of max 10 URLs per TinyFish Fetch call.
  const batches: string[][] = [];
  for (let i = 0; i < toFetch.length; i += 10) {
    batches.push(toFetch.slice(i, i + 10));
  }

  await Promise.all(
    batches.map((batch) =>
      tinyfishLimiter(async () => {
        const body: Record<string, unknown> = {
          urls: batch,
          format: "markdown",
        };
        if (options?.purpose) {
          body.purpose = options.purpose;
        }

        const res = await callTinyFishWithRetry(
          FETCH_ENDPOINT,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify(body),
          },
          FETCH_TIMEOUT_MS
        );

        const data = (await res.json()) as RawFetchResponse;
        const returnedUrls = new Set<string>();

        if (Array.isArray(data.results)) {
          for (const item of data.results) {
            const text = typeof item.text === "string" ? item.text : "";
            const status: CachedPage["status"] =
              text.trim().length >= 500 ? "ok" : "thin";
            const page: CachedPage = {
              url: item.url,
              title: item.title ?? "",
              text,
              status,
              fetchedAt: Date.now(),
            };
            returnedUrls.add(item.url);
            output.set(item.url, page);
            if (useCache) {
              setCachedPage(item.url, page);
            }
          }
        }

        if (Array.isArray(data.errors)) {
          for (const errItem of data.errors) {
            if (!errItem.url) continue;
            returnedUrls.add(errItem.url);
            console.warn(
              `[TinyFish Fetch] URL error for ${errItem.url}: ${
                errItem.error ?? errItem.message ?? "unknown error"
              }`
            );
            output.set(errItem.url, {
              url: errItem.url,
              title: "",
              text: "",
              status: "failed",
              fetchedAt: Date.now(),
            });
          }
        }

        // Ensure any URL in the batch missing from both results and errors is marked failed.
        for (const requestedUrl of batch) {
          if (!returnedUrls.has(requestedUrl) && !output.has(requestedUrl)) {
            output.set(requestedUrl, {
              url: requestedUrl,
              title: "",
              text: "",
              status: "failed",
              fetchedAt: Date.now(),
            });
          }
        }
      })
    )
  );

  return output;
}
