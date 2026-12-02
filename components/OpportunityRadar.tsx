"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Filter,
  Loader2,
  MapPin,
  Moon,
  Search,
  Sparkles,
  Sun,
  Trophy,
} from "lucide-react";
import {
  ALL_CATEGORIES,
  TRUSTED_SOURCES,
  type OpportunityCategory,
} from "@/config/sources";
import type {
  OpportunityItem,
  OpportunityType,
  PipelineStage,
  RadarSSEEvent,
  SourceReport,
  SourceStatus,
  UnderstandResult,
} from "@/lib/types";

const EXAMPLE_PROMPTS: Array<{
  label: string;
  lookingFor: string;
  profile: string;
  categories: OpportunityCategory[];
}> = [
  {
    label: "Paid AI/ML internship, 3rd year B.Tech",
    lookingFor: "Paid AI/ML or data science internship, remote or Bangalore, or AI hackathons",
    profile:
      "B.Tech Computer Science, 3rd year, Pune. Skills: Python, PyTorch, scikit-learn, FastAPI, SQL. Interested in NLP, LLM agents, and applied ML.",
    categories: ["Internships", "Hackathons"],
  },
  {
    label: "Hackathons for beginners in web dev",
    lookingFor: "Beginner-friendly online or India hackathons in web development and full-stack",
    profile:
      "2nd year BCA student in Jaipur. Skills: HTML, CSS, JavaScript, React, Next.js, Tailwind CSS, Node.js. Looking for team hackathons and open source.",
    categories: ["Hackathons", "Open Source"],
  },
  {
    label: "Scholarships for engineering students",
    lookingFor: "Merit or need-based scholarships and research fellowships for engineering undergrads",
    profile:
      "2nd year B.E. Electronics & Communication student in Chennai, 8.9 CGPA. Interested in embedded systems, robotics, and funded research programs.",
    categories: ["Scholarships", "Fellowships"],
  },
];

const TRACKER_STEPS: Array<{ key: PipelineStage; label: string }> = [
  { key: "understanding", label: "Understanding you" },
  { key: "searching", label: "Searching trusted sites" },
  { key: "reading", label: "Reading pages" },
  { key: "matching", label: "Matching" },
  { key: "done", label: "Done" },
];

const TYPE_BADGE_STYLES: Record<OpportunityType, string> = {
  Internship:
    "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800",
  Hackathon:
    "bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800",
  Competition:
    "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800",
  Scholarship:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
  Fellowship:
    "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800",
  "Open Source":
    "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800",
};

const ALL_TYPES: OpportunityType[] = [
  "Internship",
  "Hackathon",
  "Competition",
  "Scholarship",
  "Fellowship",
  "Open Source",
];

function getDaysUntil(isoDate: string | null): number | null {
  if (!isoDate) return null;
  const today = new Date();
  const todayUtc = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate()
  );
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return null;
  const targetUtc = Date.UTC(y, m - 1, d);
  return Math.round((targetUtc - todayUtc) / (24 * 60 * 60 * 1000));
}

function getScoreCircleClass(score: number): string {
  if (score >= 8) {
    return "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-500/70";
  }
  if (score >= 5) {
    return "border-amber-500 bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-500/70";
  }
  return "border-slate-300 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-600";
}

function getSourceDotClass(status: SourceStatus): string {
  switch (status) {
    case "ok":
      return "bg-emerald-500";
    case "thin":
      return "bg-amber-500";
    case "failed":
      return "bg-rose-500";
    case "unused":
    default:
      return "bg-slate-300 dark:bg-slate-600";
  }
}

function getSourceStatusLabel(status: SourceStatus): string {
  switch (status) {
    case "ok":
      return "ok";
    case "thin":
      return "thin";
    case "failed":
      return "failed";
    case "unused":
    default:
      return "not used";
  }
}

const DEFAULT_SOURCES: SourceReport[] = TRUSTED_SOURCES.map((s) => ({
  ...s,
  status: "unused",
  opportunitiesCount: 0,
}));

export default function OpportunityRadar() {
  const [darkMode, setDarkMode] = useState(false);
  const [lookingFor, setLookingFor] = useState("");
  const [profile, setProfile] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<OpportunityCategory[]>([]);

  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [currentStage, setCurrentStage] = useState<PipelineStage | null>(null);
  const [stageMessage, setStageMessage] = useState("");
  const [understood, setUnderstood] = useState<UnderstandResult | null>(null);
  const [readingPages, setReadingPages] = useState<
    Array<{ url: string; label: string; status: "pending" | "ok" | "thin" | "failed" }>
  >([]);
  const [matchingProgress, setMatchingProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);

  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [sources, setSources] = useState<SourceReport[]>(DEFAULT_SOURCES);
  const [meta, setMeta] = useState<{
    totalExtracted: number;
    expiredDropped: number;
    pagesRead: number;
    queriesRun: number;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Result filters & UI state
  const [typeFilter, setTypeFilter] = useState<OpportunityType | "All">("All");
  const [closingSoonOnly, setClosingSoonOnly] = useState(false);
  const [sortBy, setSortBy] = useState<"best" | "deadline">("best");
  const [sourcesExpanded, setSourcesExpanded] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem("opportunity-radar-theme");
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const isDark = saved ? saved === "dark" : prefersDark;
    setDarkMode(isDark);
    document.documentElement.classList.toggle("dark", isDark);
  }, []);

  const toggleDarkMode = () => {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.classList.toggle("dark", next);
    window.localStorage.setItem("opportunity-radar-theme", next ? "dark" : "light");
  };

  const toggleCategory = (cat: OpportunityCategory | "All") => {
    if (cat === "All") {
      setSelectedCategories([]);
      return;
    }
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const applyExample = (ex: (typeof EXAMPLE_PROMPTS)[number]) => {
    setLookingFor(ex.lookingFor);
    setProfile(ex.profile);
    setSelectedCategories(ex.categories);
    setErrorMessage(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookingFor.trim() && !profile.trim()) {
      setErrorMessage("Please describe what you are looking for or add a brief profile.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsSearching(true);
    setHasSearched(true);
    setErrorMessage(null);
    setCurrentStage("understanding");
    setStageMessage("Understanding your profile and goals...");
    setUnderstood(null);
    setReadingPages([]);
    setMatchingProgress(null);
    setOpportunities([]);
    setSources(DEFAULT_SOURCES);
    setMeta(null);
    setTypeFilter("All");
    setClosingSoonOnly(false);

    try {
      const response = await fetch("/api/radar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lookingFor,
          profile,
          categories: selectedCategories,
        }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        if (response.status === 401) {
          throw new Error("Your API key looks wrong");
        }
        if (response.status === 429) {
          throw new Error("Too many requests, wait a minute");
        }
        if (response.status === 402) {
          throw new Error("Daily free limit reached");
        }
        throw new Error("Couldn't reach TinyFish");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n\n");
        buffer = lines.pop() ?? "";

        for (const chunk of lines) {
          const dataLines = chunk
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim());

          if (dataLines.length === 0) continue;
          const rawJson = dataLines.join("\n");
          try {
            const event = JSON.parse(rawJson) as RadarSSEEvent;
            if (event.type === "stage") {
              setCurrentStage(event.stage);
              setStageMessage(event.message);
            } else if (event.type === "understood") {
              setUnderstood(event.data);
            } else if (event.type === "reading_pages") {
              setReadingPages(event.pages);
            } else if (event.type === "matching_progress") {
              setMatchingProgress({
                completed: event.completed,
                total: event.total,
              });
            } else if (event.type === "result") {
              setOpportunities(event.opportunities);
              setSources(event.sources);
              setMeta(event.meta);
            } else if (event.type === "error") {
              setErrorMessage(event.message);
            }
          } catch {
            // Ignore malformed SSE chunk
          }
        }
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      const msg = err instanceof Error ? err.message : "Couldn't reach TinyFish";
      setErrorMessage(msg);
    } finally {
      setIsSearching(false);
    }
  };

  const filteredOpportunities = useMemo(() => {
    let list = [...opportunities];

    if (typeFilter !== "All") {
      list = list.filter((item) => item.type === typeFilter);
    }

    if (closingSoonOnly) {
      list = list.filter((item) => {
        const days = getDaysUntil(item.deadline_iso);
        return days !== null && days >= 0 && days <= 14;
      });
    }

    list.sort((a, b) => {
      if (sortBy === "deadline") {
        if (a.deadline_iso && b.deadline_iso) {
          const cmp = a.deadline_iso.localeCompare(b.deadline_iso);
          return cmp !== 0 ? cmp : b.fit_score - a.fit_score;
        }
        if (a.deadline_iso && !b.deadline_iso) return -1;
        if (!a.deadline_iso && b.deadline_iso) return 1;
        return b.fit_score - a.fit_score;
      }
      if (b.fit_score !== a.fit_score) return b.fit_score - a.fit_score;
      if (a.deadline_iso && b.deadline_iso) {
        return a.deadline_iso.localeCompare(b.deadline_iso);
      }
      if (a.deadline_iso && !b.deadline_iso) return -1;
      if (!a.deadline_iso && b.deadline_iso) return 1;
      return 0;
    });

    return list;
  }, [opportunities, typeFilter, closingSoonOnly, sortBy]);

  const currentStageIndex = currentStage
    ? TRACKER_STEPS.findIndex((s) => s.key === currentStage)
    : -1;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/80 backdrop-blur-md dark:border-slate-800/80 dark:bg-slate-950/80">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
              <Compass className="h-5 w-5" />
            </div>
            <span className="text-lg font-semibold tracking-tight">
              Opportunity Radar
            </span>
          </div>
          <button
            type="button"
            onClick={toggleDarkMode}
            aria-label="Toggle dark mode"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        {/* Hero & Search Form */}
        <section className="rounded-3xl border border-slate-200/90 bg-white p-6 shadow-sm sm:p-8 dark:border-slate-800 dark:bg-slate-900">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300">
              <Sparkles className="h-3.5 w-3.5" />
              Live web discovery powered by TinyFish &amp; Gemini
            </div>
            <h1 className="mt-3 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl dark:text-white">
              Opportunity Radar
            </h1>
            <p className="mt-2 text-base text-slate-600 sm:text-lg dark:text-slate-300">
              Live opportunities from 20 trusted sources, matched to you
            </p>
          </div>

          {/* 3 Example Buttons */}
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Try an example:
            </span>
            {EXAMPLE_PROMPTS.map((ex) => (
              <button
                key={ex.label}
                type="button"
                onClick={() => applyExample(ex)}
                className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/50 dark:hover:text-indigo-300"
              >
                {ex.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-5">
            <div className="grid gap-5 md:grid-cols-2">
              <div>
                <label
                  htmlFor="looking-for"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  What are you looking for?
                </label>
                <textarea
                  id="looking-for"
                  rows={3}
                  value={lookingFor}
                  onChange={(e) => setLookingFor(e.target.value)}
                  placeholder='e.g. "paid ML internship, remote, or AI hackathons"'
                  className="mt-1.5 w-full rounded-2xl border border-slate-200 bg-slate-50/60 px-4 py-3 text-sm text-slate-900 placeholder-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100 dark:placeholder-slate-500 dark:focus:border-indigo-400 dark:focus:bg-slate-950"
                />
              </div>

              <div>
                <label
                  htmlFor="about-you"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  About you
                </label>
                <textarea
                  id="about-you"
                  rows={3}
                  value={profile}
                  onChange={(e) => setProfile(e.target.value)}
                  placeholder="Course, year, college/city, skills, and interests (2–4 lines)"
                  className="mt-1.5 w-full rounded-2xl border border-slate-200 bg-slate-50/60 px-4 py-3 text-sm text-slate-900 placeholder-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100 dark:placeholder-slate-500 dark:focus:border-indigo-400 dark:focus:bg-slate-950"
                />
              </div>
            </div>

            {/* Category Chips */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                Categories:
              </span>
              <button
                type="button"
                onClick={() => toggleCategory("All")}
                className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                  selectedCategories.length === 0
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                }`}
              >
                All (Auto)
              </button>
              {ALL_CATEGORIES.map((cat) => {
                const active = selectedCategories.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => toggleCategory(cat)}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                      active
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="submit"
                disabled={isSearching}
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 dark:focus:ring-offset-slate-900"
              >
                {isSearching ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Scanning live sources...
                  </>
                ) : (
                  <>
                    <Search className="h-4 w-4" />
                    Find opportunities
                  </>
                )}
              </button>

              <p className="text-xs text-slate-500 dark:text-slate-400">
                Only currently open or upcoming opportunities are returned. Expired deadlines are automatically filtered out.
              </p>
            </div>
          </form>
        </section>

        {/* Friendly Error Banner */}
        {errorMessage && (
          <div className="mt-6 flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
            <div>
              <p className="font-semibold">Unable to complete search</p>
              <p className="mt-0.5">{errorMessage}</p>
            </div>
          </div>
        )}

        {/* Live Progress Tracker */}
        {hasSearched && currentStage && (
          <section className="mt-6 rounded-3xl border border-slate-200/90 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                Live Radar Progress
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {stageMessage}
                {currentStage === "matching" && matchingProgress
                  ? ` (${matchingProgress.completed}/${matchingProgress.total})`
                  : ""}
              </span>
            </div>

            {/* Stepper */}
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
              {TRACKER_STEPS.map((step, idx) => {
                const isDone =
                  currentStage === "done" || idx < currentStageIndex;
                const isActive =
                  currentStage !== "done" && idx === currentStageIndex;

                return (
                  <div
                    key={step.key}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                      isDone
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                        : isActive
                          ? "border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300"
                          : "border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-500"
                    }`}
                  >
                    {isDone ? (
                      <Check className="h-3.5 w-3.5 shrink-0" />
                    ) : isActive ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    ) : (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-current opacity-40" />
                    )}
                    <span className="truncate">{step.label}</span>
                  </div>
                );
              })}
            </div>

            {/* Extracted Keyword Chips */}
            {understood && understood.keywords.length > 0 && (
              <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  AI understood your search keywords:
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {understood.keywords.map((kw) => (
                    <span
                      key={kw}
                      className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                    >
                      {kw}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Page-Reading Pills */}
            {readingPages.length > 0 && (
              <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Pages being read ({readingPages.filter((p) => p.status !== "pending").length}/{readingPages.length}):
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {readingPages.map((page) => (
                    <span
                      key={page.url}
                      title={page.url}
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300"
                    >
                      {page.status === "pending" ? (
                        <Loader2 className="h-2.5 w-2.5 animate-spin text-indigo-500" />
                      ) : (
                        <span
                          className={`h-2 w-2 rounded-full ${getSourceDotClass(
                            page.status
                          )}`}
                        />
                      )}
                      <span className="max-w-[180px] truncate">{page.label}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Results Section */}
        {hasSearched && !isSearching && !errorMessage && (
          <section className="mt-8">
            {/* Filters Bar */}
            <div className="flex flex-col gap-4 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center gap-1.5">
                <Filter className="mr-1 h-4 w-4 text-slate-400" />
                <button
                  type="button"
                  onClick={() => setTypeFilter("All")}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    typeFilter === "All"
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                  }`}
                >
                  All ({opportunities.length})
                </button>
                {ALL_TYPES.map((t) => {
                  const count = opportunities.filter((o) => o.type === t).length;
                  if (count === 0) return null;
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTypeFilter(t)}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                        typeFilter === t
                          ? "bg-indigo-600 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                      }`}
                    >
                      {t} ({count})
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setClosingSoonOnly((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                    closingSoonOnly
                      ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  Closing soon
                </button>

                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Sort:</span>
                  <select
                    value={sortBy}
                    onChange={(e) =>
                      setSortBy(e.target.value as "best" | "deadline")
                    }
                    className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <option value="best">Best match</option>
                    <option value="deadline">Deadline</option>
                  </select>
                </div>
              </div>
            </div>

            {meta && (
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                Showing {filteredOpportunities.length} of {opportunities.length} open opportunities
                {meta.expiredDropped > 0
                  ? ` (${meta.expiredDropped} expired filtered out)`
                  : ""}
                {" · "}
                {meta.pagesRead} pages analyzed
              </p>
            )}

            {/* Empty State or Cards Grid */}
            {filteredOpportunities.length === 0 ? (
              <div className="mt-6 rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
                <Search className="mx-auto h-10 w-10 text-slate-300 dark:text-slate-600" />
                <h3 className="mt-3 text-base font-semibold text-slate-800 dark:text-slate-100">
                  No currently open opportunities matched
                </h3>
                <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500 dark:text-slate-400">
                  {opportunities.length > 0
                    ? "Try clearing your type filter or turning off \"Closing soon\" to see all discovered results."
                    : "All expired listings were filtered out. Try broadening your keywords, selecting All categories, or adjusting your location preference."}
                </p>
              </div>
            ) : (
              <div className="mt-5 grid gap-5 md:grid-cols-2">
                {filteredOpportunities.map((item) => {
                  const daysLeft = getDaysUntil(item.deadline_iso);
                  const isUrgent = daysLeft !== null && daysLeft >= 0 && daysLeft <= 7;
                  const isMissingDeadline = item.deadline_iso === null;

                  return (
                    <article
                      key={item.id}
                      className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm transition hover:shadow-md dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div>
                        {/* Card Top Row: Type Badge + Fit Score Circle */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                                TYPE_BADGE_STYLES[item.type]
                              }`}
                            >
                              {item.type}
                            </span>
                            {item.stipend_or_prize && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                <Trophy className="h-3 w-3 text-amber-500" />
                                {item.stipend_or_prize}
                              </span>
                            )}
                          </div>

                          <div
                            title={`Fit score: ${item.fit_score}/10`}
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold ${getScoreCircleClass(
                              item.fit_score
                            )}`}
                          >
                            {item.fit_score}
                          </div>
                        </div>

                        {/* Title & Org */}
                        <h3 className="mt-3 text-lg font-semibold leading-snug text-slate-900 dark:text-white">
                          {item.title}
                        </h3>
                        <p className="mt-0.5 text-sm font-medium text-slate-600 dark:text-slate-300">
                          {item.organization}
                        </p>

                        {/* Mode, Location, Deadline */}
                        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                          <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400">
                            <MapPin className="h-3.5 w-3.5 text-slate-400" />
                            {item.mode}
                            {item.location ? ` · ${item.location}` : ""}
                          </span>

                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              isUrgent
                                ? "text-rose-600 dark:text-rose-400"
                                : isMissingDeadline
                                  ? "text-slate-400 dark:text-slate-500"
                                  : "text-slate-700 dark:text-slate-300"
                            }`}
                          >
                            <Calendar className="h-3.5 w-3.5" />
                            {isMissingDeadline
                              ? "Deadline not listed - check link"
                              : `${item.deadline_text}${
                                  daysLeft !== null
                                    ? daysLeft === 0
                                      ? " (Today!)"
                                      : daysLeft <= 7
                                        ? ` (${daysLeft}d left)`
                                        : ""
                                    : ""
                                }`}
                          </span>
                        </div>

                        {/* Eligibility */}
                        <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            Eligibility:
                          </span>{" "}
                          {item.eligibility}
                        </p>

                        {/* Why it fits */}
                        <p className="mt-2.5 text-sm italic text-slate-700 dark:text-slate-300">
                          &ldquo;{item.why_it_fits}&rdquo;
                        </p>

                        {/* Matched Keywords */}
                        {item.keyword_matches.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {item.keyword_matches.map((kw) => (
                              <span
                                key={kw}
                                className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                              >
                                {kw}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Card Footer */}
                      <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                        <span className="text-xs text-slate-400 dark:text-slate-500">
                          via {item.source_name}
                        </span>
                        <a
                          href={item.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500"
                        >
                          Apply / View
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Collapsible Sources Panel */}
        <section className="mt-8 rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setSourcesExpanded((v) => !v)}
            className="flex w-full items-center justify-between px-5 py-4 text-left"
          >
            <div className="flex items-center gap-2.5">
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                Sources ({sources.length})
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {sources.filter((s) => s.status === "ok").length} ok ·{" "}
                {sources.filter((s) => s.status === "thin").length} thin ·{" "}
                {sources.filter((s) => s.status === "failed").length} failed
              </span>
            </div>
            {sourcesExpanded ? (
              <ChevronUp className="h-4 w-4 text-slate-500" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-500" />
            )}
          </button>

          {sourcesExpanded && (
            <div className="border-t border-slate-100 px-5 py-4 dark:border-slate-800">
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {sources.map((src) => (
                  <a
                    key={src.name}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2.5 text-xs transition hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-950/50 dark:hover:border-indigo-700"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="flex items-center gap-2">
                        <span
                          title={getSourceStatusLabel(src.status)}
                          className={`h-2.5 w-2.5 shrink-0 rounded-full ${getSourceDotClass(
                            src.status
                          )}`}
                        />
                        <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                          {src.name}
                        </span>
                      </div>
                      <p className="mt-0.5 pl-4 text-[11px] text-slate-400 dark:text-slate-500">
                        {src.category} · {getSourceStatusLabel(src.status)}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-white px-2 py-0.5 font-semibold text-slate-700 shadow-2xs dark:bg-slate-800 dark:text-slate-200">
                      {src.opportunitiesCount}
                    </span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
