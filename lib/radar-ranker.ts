import type { RawExtractedOpportunity } from "@/lib/gemini";
import type {
  OpportunityItem,
  OpportunityMode,
  OpportunityType,
} from "@/lib/types";

const VALID_TYPES: OpportunityType[] = [
  "Internship",
  "Hackathon",
  "Competition",
  "Scholarship",
  "Fellowship",
  "Open Source",
];

const VALID_MODES: OpportunityMode[] = [
  "Online",
  "In-person",
  "Hybrid",
  "Remote",
  "Unknown",
];

function normalizeType(raw: string | undefined): OpportunityType {
  if (!raw) return "Competition";
  const lower = raw.trim().toLowerCase();
  const match = VALID_TYPES.find((t) => t.toLowerCase() === lower);
  if (match) return match;
  if (lower.includes("intern")) return "Internship";
  if (lower.includes("hack")) return "Hackathon";
  if (lower.includes("scholar")) return "Scholarship";
  if (lower.includes("fellow")) return "Fellowship";
  if (lower.includes("open")) return "Open Source";
  return "Competition";
}

function normalizeMode(raw: string | undefined): OpportunityMode {
  if (!raw) return "Unknown";
  const lower = raw.trim().toLowerCase();
  const match = VALID_MODES.find((m) => m.toLowerCase() === lower);
  if (match) return match;
  if (lower.includes("remote") || lower.includes("wfh")) return "Remote";
  if (lower.includes("online") || lower.includes("virtual")) return "Online";
  if (lower.includes("hybrid")) return "Hybrid";
  if (lower.includes("in-person") || lower.includes("offline") || lower.includes("onsite")) {
    return "In-person";
  }
  return "Unknown";
}

function normalizeIsoDate(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  // Ensure date did not roll over (e.g., 2026-02-31 -> March)
  if (parsed.toISOString().slice(0, 10) !== trimmed) return null;
  return trimmed;
}

function resolveSafeLink(candidate: string | undefined, fallbackUrl: string): string {
  const tryUrl = (raw: string): string | null => {
    try {
      const parsed = new URL(raw, fallbackUrl);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString();
      }
      return null;
    } catch {
      return null;
    }
  };

  if (candidate && candidate.trim()) {
    const resolved = tryUrl(candidate.trim());
    if (resolved) return resolved;
  }
  return tryUrl(fallbackUrl) ?? fallbackUrl;
}

function normalizeKeyPart(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function infoRichness(item: OpportunityItem): number {
  let score = item.fit_score;
  if (item.deadline_iso) score += 5;
  if (item.stipend_or_prize) score += 3;
  if (item.eligibility) score += 2;
  if (item.evidence) score += 2;
  score += Math.min(item.keyword_matches.length, 4);
  return score;
}

export interface ExtractedWithSource {
  raw: RawExtractedOpportunity;
  pageUrl: string;
  sourceName: string;
}

export function validateAndRankOpportunities(
  items: ExtractedWithSource[],
  todayIso: string
): { opportunities: OpportunityItem[]; expiredDropped: number } {
  let expiredDropped = 0;
  const deduped = new Map<string, OpportunityItem>();

  for (const entry of items) {
    const { raw, pageUrl, sourceName } = entry;
    if (!raw || !raw.title || !raw.title.trim()) continue;

    const deadlineIso = normalizeIsoDate(raw.deadline_iso);

    // Step 6: Drop expired items strictly before today. Never show expired items.
    if (deadlineIso !== null && deadlineIso < todayIso) {
      expiredDropped += 1;
      continue;
    }

    const fitScore = Math.max(
      1,
      Math.min(10, Math.round(Number(raw.fit_score) || 5))
    );

    const normalized: OpportunityItem = {
      id: `${normalizeKeyPart(raw.title)}::${normalizeKeyPart(
        raw.organization || sourceName
      )}`,
      title: raw.title.trim(),
      organization: (raw.organization || sourceName).trim(),
      type: normalizeType(raw.type),
      mode: normalizeMode(raw.mode),
      location: (raw.location || "India / Online").trim(),
      deadline_text:
        deadlineIso === null
          ? "Deadline not listed - check link"
          : (raw.deadline_text || deadlineIso).trim(),
      deadline_iso: deadlineIso,
      eligibility: (raw.eligibility || "See official listing for eligibility").trim(),
      stipend_or_prize:
        raw.stipend_or_prize && raw.stipend_or_prize.trim()
          ? raw.stipend_or_prize.trim()
          : null,
      link: resolveSafeLink(raw.link, pageUrl),
      evidence: (raw.evidence || "").trim(),
      keyword_matches: Array.isArray(raw.keyword_matches)
        ? raw.keyword_matches.filter((k) => typeof k === "string" && k.trim())
        : [],
      fit_score: fitScore,
      why_it_fits: (
        raw.why_it_fits || "Matches your profile and search criteria."
      ).trim(),
      source_name: sourceName,
    };

    const existing = deduped.get(normalized.id);
    if (!existing || infoRichness(normalized) > infoRichness(existing)) {
      deduped.set(normalized.id, normalized);
    }
  }

  const ranked = Array.from(deduped.values())
    .sort((a, b) => {
      if (b.fit_score !== a.fit_score) {
        return b.fit_score - a.fit_score;
      }
      if (a.deadline_iso && b.deadline_iso) {
        return a.deadline_iso.localeCompare(b.deadline_iso);
      }
      if (a.deadline_iso && !b.deadline_iso) return -1;
      if (!a.deadline_iso && b.deadline_iso) return 1;
      return 0;
    })
    .slice(0, 30);

  return { opportunities: ranked, expiredDropped };
}
