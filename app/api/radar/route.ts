import { NextRequest } from "next/server";
import {
  ALL_CATEGORIES,
  TRUSTED_SOURCES,
  type OpportunityCategory,
  type TrustedSource,
} from "@/config/sources";
import { getCachedPage, type CachedPage } from "@/lib/cache";
import { toFriendlyErrorMessage } from "@/lib/errors";
import {
  extractAndMatchOpportunities,
  triageSearchResults,
  understandUser,
} from "@/lib/gemini";
import {
  validateAndRankOpportunities,
  type ExtractedWithSource,
} from "@/lib/radar-ranker";
import {
  fetchTinyFishUrls,
  searchTinyFish,
  type TinyFishSearchResultItem,
} from "@/lib/tinyfish";
import type {
  RadarRequestInput,
  RadarSSEEvent,
  SourceReport,
  SourceStatus,
} from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 300;

const EXCLUDED_OPEN_WEB_DOMAINS = [
  "instagram.com",
  "facebook.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "youtube.com",
  "reddit.com",
  "pinterest.com",
  "quora.com",
  "medium.com",
];

function formatDateIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function matchSourceForUrl(url: string): TrustedSource | undefined {
  const exact = TRUSTED_SOURCES.find((s) => s.url === url);
  if (exact) return exact;
  const host = getHostname(url);
  if (!host) return undefined;
  return TRUSTED_SOURCES.find(
    (s) => host === s.domain || host.endsWith(`.${s.domain}`)
  );
}

function makeKeywordSlug(keyword: string): string {
  return keyword
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function makePageLabel(url: string, sourceName?: string): string {
  if (sourceName && sourceName !== "Web Search") {
    try {
      const parsed = new URL(url);
      const path = parsed.pathname.replace(/\/$/, "");
      return path && path !== "" ? `${sourceName} (${path.slice(0, 28)})` : sourceName;
    } catch {
      return sourceName;
    }
  }
  const host = getHostname(url);
  return host || url.slice(0, 32);
}

export async function POST(req: NextRequest) {
  let body: RadarRequestInput;
  try {
    body = (await req.json()) as RadarRequestInput;
  } catch {
    return new Response(
      JSON.stringify({ error: "Invalid request payload." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const lookingFor = (body.lookingFor ?? "").trim();
  const profile = (body.profile ?? "").trim();
  const requestedCategories = Array.isArray(body.categories)
    ? body.categories.filter((c): c is OpportunityCategory =>
        (ALL_CATEGORIES as string[]).includes(c)
      )
    : [];

  if (!lookingFor && !profile) {
    return new Response(
      JSON.stringify({
        error: "Please enter what you are looking for or a short profile.",
      }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: RadarSSEEvent) => {
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
          );
        } catch {
          // Stream closed by client
        }
      };

      try {
        const now = new Date();
        const todayIso = formatDateIso(now);
        const sixtyDaysAgo = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
        const sixtyDaysAgoIso = formatDateIso(sixtyDaysAgo);

        // ============================================================
        // STEP 1 - UNDERSTAND (Gemini)
        // ============================================================
        send({
          type: "stage",
          stage: "understanding",
          message: "Understanding your profile and goals...",
        });

        const understood = await understandUser({
          lookingFor: lookingFor || "Open student opportunities",
          profile: profile || "Indian college student",
          selectedCategories: requestedCategories,
          todayIso,
        });

        console.log("[Step 1 - Understand] Result:", JSON.stringify(understood, null, 2));
        send({ type: "understood", data: understood });

        // ============================================================
        // STEP 2 - GATHER (A: TinyFish Search, B: Source listing pages)
        // ============================================================
        send({
          type: "stage",
          stage: "searching",
          message: "Searching trusted sources and live listings...",
        });

        const activeCategories =
          requestedCategories.length > 0
            ? requestedCategories
            : understood.categories.length > 0
              ? understood.categories
              : ALL_CATEGORIES;

        const activeSources = TRUSTED_SOURCES.filter((s) =>
          activeCategories.includes(s.category)
        );
        const activeDomains = Array.from(
          new Set(activeSources.map((s) => s.domain))
        );

        const queries =
          understood.search_queries.length > 0
            ? understood.search_queries.slice(0, 5)
            : [`${lookingFor} India apply 2026`];

        // Run A (keyword searches) and B (listing URL prep) in parallel
        const taskA = async () => {
          const domainSearches = queries.map((q) =>
            searchTinyFish({
              query: q,
              location: "IN",
              language: "en",
              after_date: sixtyDaysAgoIso,
              include_domains: activeDomains,
              purpose: "Find currently open opportunities for Indian college students",
            }).catch((err) => {
              // Let fatal auth/rate/billing errors bubble up
              if (
                err?.statusCode === 401 ||
                err?.statusCode === 402 ||
                err?.statusCode === 429
              ) {
                throw err;
              }
              console.warn(`[Step 2A] Search failed for "${q}":`, err);
              return [] as TinyFishSearchResultItem[];
            })
          );

          const openWebSearch = searchTinyFish({
            query: queries[0],
            location: "IN",
            language: "en",
            after_date: sixtyDaysAgoIso,
            exclude_domains: EXCLUDED_OPEN_WEB_DOMAINS,
            purpose: "Open web discovery of current student opportunities in India",
          }).catch((err) => {
            if (
              err?.statusCode === 401 ||
              err?.statusCode === 402 ||
              err?.statusCode === 429
            ) {
              throw err;
            }
            console.warn("[Step 2A] Open-web search failed:", err);
            return [] as TinyFishSearchResultItem[];
          });

          const allSearchBatches = await Promise.all([
            ...domainSearches,
            openWebSearch,
          ]);

          const merged: TinyFishSearchResultItem[] = [];
          const seenUrls = new Set<string>();
          const domainCounts = new Map<string, number>();

          for (const batch of allSearchBatches) {
            for (const item of batch) {
              if (!item.url || seenUrls.has(item.url)) continue;
              const host = getHostname(item.url);
              const count = domainCounts.get(host) ?? 0;
              if (count >= 3) continue;
              seenUrls.add(item.url);
              domainCounts.set(host, count + 1);
              merged.push(item);
            }
          }

          console.log(
            `[Step 2A] Ran ${queries.length + 1} searches -> ${merged.length} unique results (max 3/domain)`
          );
          return merged;
        };

        const taskB = async () => {
          interface PlannedPage {
            url: string;
            sourceName: string;
            isOptionalKeywordPage: boolean;
            sourceUrlMatch?: string;
          }

          const planned: PlannedPage[] = activeSources.map((s) => ({
            url: s.url,
            sourceName: s.name,
            isOptionalKeywordPage: false,
            sourceUrlMatch: s.url,
          }));

          const hasInternshala = activeSources.some(
            (s) => s.domain === "internshala.com"
          );
          if (hasInternshala) {
            const topSlugs = understood.keywords
              .map(makeKeywordSlug)
              .filter((slug) => slug.length >= 2)
              .slice(0, 2);

            for (const slug of topSlugs) {
              const kwUrl = `https://internshala.com/internships/${slug}-internship/`;
              if (!planned.some((p) => p.url === kwUrl)) {
                planned.push({
                  url: kwUrl,
                  sourceName: "Internshala",
                  isOptionalKeywordPage: true,
                });
              }
            }
          }

          console.log(
            `[Step 2B] Prepared ${planned.length} listing URLs across ${activeSources.length} active sources`
          );
          return planned;
        };

        const [searchResults, listingPages] = await Promise.all([
          taskA(),
          taskB(),
        ]);

        // ============================================================
        // STEP 3 - TRIAGE SEARCH RESULTS (Gemini)
        // ============================================================
        const triaged = await triageSearchResults({
          results: searchResults,
          keywords: understood.keywords,
          todayIso,
        });

        console.log("[Step 3 - Triage] Picked URLs & reasons:", JSON.stringify(triaged, null, 2));

        // ============================================================
        // STEP 4 - FETCH (listing pages + triaged URLs, max 10/batch)
        // ============================================================
        send({
          type: "stage",
          stage: "reading",
          message: "Reading source listings and triaged opportunity pages...",
        });

        interface TargetPage {
          url: string;
          sourceName: string;
          label: string;
          isOptionalKeywordPage: boolean;
          sourceUrlMatch?: string;
        }

        const targetsMap = new Map<string, TargetPage>();
        for (const lp of listingPages) {
          targetsMap.set(lp.url, {
            url: lp.url,
            sourceName: lp.sourceName,
            label: makePageLabel(lp.url, lp.sourceName),
            isOptionalKeywordPage: lp.isOptionalKeywordPage,
            sourceUrlMatch: lp.sourceUrlMatch,
          });
        }
        for (const t of triaged) {
          if (targetsMap.has(t.url)) continue;
          const matchedSource = matchSourceForUrl(t.url);
          const sourceName = matchedSource ? matchedSource.name : getHostname(t.url) || "Web Search";
          targetsMap.set(t.url, {
            url: t.url,
            sourceName,
            label: makePageLabel(t.url, sourceName),
            isOptionalKeywordPage: false,
          });
        }

        const targets = Array.from(targetsMap.values());
        const pageResults = new Map<string, CachedPage>();

        // Seed from 30-min cache first
        const uncachedUrls: string[] = [];
        for (const target of targets) {
          const cached = getCachedPage(target.url);
          if (cached) {
            pageResults.set(target.url, cached);
          } else {
            uncachedUrls.push(target.url);
          }
        }

        const emitReadingPills = () => {
          send({
            type: "reading_pages",
            pages: targets.map((t) => {
              const fetched = pageResults.get(t.url);
              return {
                url: t.url,
                label: t.label,
                status: fetched ? fetched.status : "pending",
              };
            }),
          });
        };

        emitReadingPills();

        // Fetch uncached URLs in batches of max 10, updating UI pills as each batch completes
        const fetchBatches: string[][] = [];
        for (let i = 0; i < uncachedUrls.length; i += 10) {
          fetchBatches.push(uncachedUrls.slice(i, i + 10));
        }

        await Promise.all(
          fetchBatches.map(async (batch) => {
            try {
              const batchResult = await fetchTinyFishUrls(batch, {
                useCache: true,
                purpose: "Extract open student internships, hackathons, competitions, scholarships, fellowships, and open-source programs",
              });
              for (const [url, page] of batchResult.entries()) {
                pageResults.set(url, page);
              }
            } catch (err) {
              if (
                (err as { statusCode?: number })?.statusCode === 401 ||
                (err as { statusCode?: number })?.statusCode === 402 ||
                (err as { statusCode?: number })?.statusCode === 429
              ) {
                throw err;
              }
              console.warn("[Step 4 - Fetch] Batch error, marking batch URLs failed:", err);
              for (const url of batch) {
                if (!pageResults.has(url)) {
                  pageResults.set(url, {
                    url,
                    title: "",
                    text: "",
                    status: "failed",
                    fetchedAt: Date.now(),
                  });
                }
              }
            }
            emitReadingPills();
          })
        );

        for (const target of targets) {
          const page = pageResults.get(target.url);
          console.log(
            `[Step 4 - Fetch] ${target.url} -> ${page?.status ?? "failed"} (${page?.text.length ?? 0} chars)`
          );
        }

        // ============================================================
        // STEP 5 - EXTRACT AND MATCH (Gemini, max 4 parallel)
        // ============================================================
        const pagesToExtract = targets.filter((t) => {
          const page = pageResults.get(t.url);
          if (!page || page.status === "failed") return false;
          if (t.isOptionalKeywordPage && page.status === "thin") {
            console.log(`[Step 5] Ignoring thin optional Internshala page: ${t.url}`);
            return false;
          }
          return page.text.trim().length >= 50;
        });

        send({
          type: "stage",
          stage: "matching",
          message: `Analyzing ${pagesToExtract.length} fetched pages against your profile...`,
        });
        send({
          type: "matching_progress",
          completed: 0,
          total: pagesToExtract.length,
        });

        let completedCount = 0;
        const allExtracted: ExtractedWithSource[] = [];

        await Promise.all(
          pagesToExtract.map(async (target) => {
            const page = pageResults.get(target.url)!;
            try {
              const items = await extractAndMatchOpportunities({
                pageText: page.text,
                pageUrl: target.url,
                sourceName: target.sourceName,
                todayIso,
                keywords: understood.keywords,
                profile: `${lookingFor}\n${profile}`.trim(),
              });
              console.log(
                `[Step 5 - Extract] ${target.url} (${target.sourceName}) -> extracted ${items.length} items`
              );
              for (const raw of items) {
                allExtracted.push({
                  raw,
                  pageUrl: target.url,
                  sourceName: target.sourceName,
                });
              }
            } catch (err) {
              if (
                (err as { statusCode?: number })?.statusCode === 401 ||
                (err as { statusCode?: number })?.statusCode === 402 ||
                (err as { statusCode?: number })?.statusCode === 429
              ) {
                throw err;
              }
              console.warn(`[Step 5 - Extract] Failed on ${target.url}:`, err);
            } finally {
              completedCount += 1;
              send({
                type: "matching_progress",
                completed: completedCount,
                total: pagesToExtract.length,
              });
            }
          })
        );

        // ============================================================
        // STEP 6 - VALIDATE AND RANK (in code, not AI)
        // ============================================================
        const { opportunities, expiredDropped } = validateAndRankOpportunities(
          allExtracted,
          todayIso
        );

        console.log(
          `[Step 6 - Validate & Rank] Extracted=${allExtracted.length}, ExpiredDropped=${expiredDropped}, FinalReturned=${opportunities.length}`
        );

        // Build source reports for all 20 sources
        const oppCountsBySource = new Map<string, number>();
        for (const opp of opportunities) {
          oppCountsBySource.set(
            opp.source_name,
            (oppCountsBySource.get(opp.source_name) ?? 0) + 1
          );
        }

        const activeSourceSet = new Set(activeSources.map((s) => s.name));
        const sourceReports: SourceReport[] = TRUSTED_SOURCES.map((source) => {
          if (!activeSourceSet.has(source.name)) {
            return {
              ...source,
              status: "unused" as SourceStatus,
              opportunitiesCount: 0,
            };
          }
          const page = pageResults.get(source.url);
          const status: SourceStatus = page ? page.status : "failed";
          return {
            ...source,
            status,
            opportunitiesCount: oppCountsBySource.get(source.name) ?? 0,
            charsFetched: page?.text.length ?? 0,
          };
        });

        send({
          type: "stage",
          stage: "done",
          message: "Done",
        });

        send({
          type: "result",
          opportunities,
          sources: sourceReports,
          meta: {
            totalExtracted: allExtracted.length,
            expiredDropped,
            pagesRead: pagesToExtract.length,
            queriesRun: queries.length + 1,
          },
        });
      } catch (err) {
        const friendly = toFriendlyErrorMessage(err);
        console.error("[Radar Pipeline] Error:", err);
        send({ type: "error", message: friendly });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
