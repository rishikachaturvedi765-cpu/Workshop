import { GoogleGenAI } from "@google/genai";
import { ALL_CATEGORIES, type OpportunityCategory } from "@/config/sources";
import { FriendlyApiError } from "@/lib/errors";
import { createLimiter } from "@/lib/limiter";
import type { TinyFishSearchResultItem } from "@/lib/tinyfish";
import type { TriagedUrl, UnderstandResult } from "@/lib/types";

const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
const FALLBACK_FLASH_MODELS = [
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
];
const geminiExtractLimiter = createLimiter(4);

function getGeminiClient(): { ai: GoogleGenAI; models: string[] } {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new FriendlyApiError(401, "Your API key looks wrong");
  }
  const primary = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const models = [
    primary,
    ...FALLBACK_FLASH_MODELS.filter((m) => m !== primary),
  ];
  return { ai: new GoogleGenAI({ apiKey }), models };
}

function isTransientQuotaOrBusyError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const status = (err as { status?: number })?.status;
  return (
    status === 429 ||
    status === 503 ||
    msg.includes("429") ||
    msg.includes("503") ||
    msg.includes("resource_exhausted") ||
    msg.includes("unavailable") ||
    msg.includes("high demand")
  );
}

async function generateJsonWithFallback<T>(prompt: string): Promise<T> {
  const { ai, models } = getGeminiClient();
  let lastErr: unknown;

  for (let i = 0; i < models.length; i += 1) {
    const model = models[i];
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
        },
      });
      return parseJsonResponse<T>(response.text);
    } catch (err) {
      lastErr = err;
      if (isTransientQuotaOrBusyError(err) && i < models.length - 1) {
        console.warn(
          `[Gemini] Model "${model}" unavailable/rate-limited; falling back to "${models[i + 1]}"`
        );
        continue;
      }
      mapGeminiError(err);
    }
  }

  mapGeminiError(lastErr);
}

function parseJsonResponse<T>(rawText: string | undefined): T {
  if (!rawText) {
    throw new Error("Empty JSON response from Gemini");
  }
  const trimmed = rawText.trim();
  // Strip accidental markdown code fences if present
  const cleaned = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(cleaned) as T;
}

function mapGeminiError(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (
    lower.includes("401") ||
    lower.includes("403") ||
    lower.includes("api key") ||
    lower.includes("api_key_invalid")
  ) {
    throw new FriendlyApiError(401, "Your API key looks wrong", err);
  }
  if (lower.includes("429") || lower.includes("resource_exhausted") || lower.includes("quota")) {
    throw new FriendlyApiError(429, "Too many requests, wait a minute", err);
  }
  if (lower.includes("503") || lower.includes("unavailable") || lower.includes("high demand")) {
    throw new FriendlyApiError(503, "Gemini is temporarily busy, please try again in a moment", err);
  }
  throw err;
}

export async function understandUser(params: {
  lookingFor: string;
  profile: string;
  selectedCategories: OpportunityCategory[];
  todayIso: string;
}): Promise<UnderstandResult> {
  const categoryHint =
    params.selectedCategories.length > 0
      ? `The student explicitly filtered to these categories: ${params.selectedCategories.join(", ")}. Align categories and search_queries with them.`
      : `Choose 1 or more relevant categories from: ${ALL_CATEGORIES.join(", ")}.`;

  const prompt = `You are helping an Indian college student find currently open opportunities (internships, hackathons, competitions, scholarships, fellowships, open-source programs).
Today's date is ${params.todayIso}.

Student's goal:
${params.lookingFor}

Student's profile:
${params.profile}

${categoryHint}

Return a single JSON object with EXACTLY these keys:
{
  "categories": [subset of: "Internships", "Hackathons", "Competitions", "Scholarships", "Fellowships", "Open Source"],
  "keywords": [5 to 8 specific keywords, e.g. "machine learning", "NLP", "Python", "stipend"],
  "skills": [list of concrete skills extracted from profile/goal],
  "level": "1st year" | "2nd year" | "3rd year" | "final year" | "graduate",
  "location_preference": "remote" | "<city>" | "any",
  "search_queries": [5 short, specific search queries combining keywords with opportunity words like "internship apply", "hackathon registration open", "scholarship 2026-27 last date", "fellowship 2027 apply"]
}`;

  const parsed = await generateJsonWithFallback<Partial<UnderstandResult>>(prompt);

  const validCategories = (parsed.categories ?? []).filter((c): c is OpportunityCategory =>
    (ALL_CATEGORIES as string[]).includes(c)
  );

  return {
    categories:
      params.selectedCategories.length > 0
        ? params.selectedCategories
        : validCategories.length > 0
          ? validCategories
          : ALL_CATEGORIES,
    keywords: (parsed.keywords ?? []).slice(0, 8).filter(Boolean),
    skills: (parsed.skills ?? []).filter(Boolean),
    level: parsed.level || "3rd year",
    location_preference: parsed.location_preference || "any",
    search_queries: (parsed.search_queries ?? []).slice(0, 5).filter(Boolean),
  };
}

export async function triageSearchResults(params: {
  results: TinyFishSearchResultItem[];
  keywords: string[];
  todayIso: string;
}): Promise<TriagedUrl[]> {
  if (params.results.length === 0) return [];

  const compactResults = params.results.map((r) => ({
    title: r.title,
    snippet: r.snippet,
    url: r.url,
    date: r.date ?? null,
  }));

  const prompt = `Today's date is ${params.todayIso}.
Target keywords: ${params.keywords.join(", ")}.

Review these search results and pick up to 8 most promising URLs that look like a SPECIFIC opportunity page or a live listing page for Indian college students.
REJECT listicles ("top 10", "best", "how to", "tips"), news recaps, winners/results pages, and anything clearly past its date.

Search results:
${JSON.stringify(compactResults, null, 2)}

Return a JSON array of at most 8 objects:
[{ "url": "...", "reason": "short reason why this looks promising and currently open" }]`;

  const parsed = await generateJsonWithFallback<TriagedUrl[]>(prompt);
  if (!Array.isArray(parsed)) return [];
  const allowedUrls = new Set(params.results.map((r) => r.url));
  return parsed
    .filter((item) => item && typeof item.url === "string" && allowedUrls.has(item.url))
    .slice(0, 8);
}

export interface RawExtractedOpportunity {
  title: string;
  organization: string;
  type: string;
  mode: string;
  location: string;
  deadline_text: string;
  deadline_iso: string | null;
  eligibility: string;
  stipend_or_prize: string | null;
  link: string;
  evidence: string;
  keyword_matches: string[];
  fit_score: number;
  why_it_fits: string;
}

export async function extractAndMatchOpportunities(params: {
  pageText: string;
  pageUrl: string;
  sourceName: string;
  todayIso: string;
  keywords: string[];
  profile: string;
}): Promise<RawExtractedOpportunity[]> {
  const truncatedText = params.pageText.slice(0, 20_000);
  if (truncatedText.trim().length < 50) return [];

  return geminiExtractLimiter(async () => {
    const prompt = `Today's date is ${params.todayIso}.
Source name: ${params.sourceName}
Page URL: ${params.pageUrl}
Student keywords: ${params.keywords.join(", ")}
Student profile: ${params.profile}

Extract ONLY real, specific opportunities that are currently open or upcoming as of today (${params.todayIso}). Ignore ads, navigation, and expired items. If the page only shows past dates or the program is between cycles, return an empty array. NEVER invent or guess deadlines.

Return a JSON array, max 10 items:
[{
  "title": "...",
  "organization": "...",
  "type": "Internship|Hackathon|Competition|Scholarship|Fellowship|Open Source",
  "mode": "Online|In-person|Hybrid|Remote|Unknown",
  "location": "...",
  "deadline_text": "...",
  "deadline_iso": "YYYY-MM-DD or null",
  "eligibility": "one line",
  "stipend_or_prize": "string or null",
  "link": "the specific opportunity URL if present in the page, otherwise the page URL",
  "evidence": "short quote from the page showing the deadline or open status",
  "keyword_matches": ["which user keywords it matches"],
  "fit_score": 1-10,
  "why_it_fits": "one sentence written directly to the student"
}]

PAGE CONTENT (first 20000 chars):
${truncatedText}`;

    const parsed = await generateJsonWithFallback<RawExtractedOpportunity[]>(prompt);
    return Array.isArray(parsed) ? parsed.slice(0, 10) : [];
  });
}
