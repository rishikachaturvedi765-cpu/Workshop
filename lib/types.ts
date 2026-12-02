import type { OpportunityCategory } from "@/config/sources";

export type OpportunityType =
  | "Internship"
  | "Hackathon"
  | "Competition"
  | "Scholarship"
  | "Fellowship"
  | "Open Source";

export type OpportunityMode =
  | "Online"
  | "In-person"
  | "Hybrid"
  | "Remote"
  | "Unknown";

export interface RadarRequestInput {
  lookingFor: string;
  profile: string;
  categories?: OpportunityCategory[];
}

export interface UnderstandResult {
  categories: OpportunityCategory[];
  keywords: string[];
  skills: string[];
  level: string;
  location_preference: string;
  search_queries: string[];
}

export interface TriagedUrl {
  url: string;
  reason: string;
}

export type SourceStatus = "ok" | "thin" | "failed" | "unused";

export interface SourceReport {
  name: string;
  url: string;
  domain: string;
  category: OpportunityCategory;
  jsHeavy: boolean;
  status: SourceStatus;
  opportunitiesCount: number;
  charsFetched?: number;
}

export interface OpportunityItem {
  id: string;
  title: string;
  organization: string;
  type: OpportunityType;
  mode: OpportunityMode;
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
  source_name: string;
}

export type PipelineStage =
  | "understanding"
  | "searching"
  | "reading"
  | "matching"
  | "done";

export type RadarSSEEvent =
  | {
      type: "stage";
      stage: PipelineStage;
      message: string;
    }
  | {
      type: "understood";
      data: UnderstandResult;
    }
  | {
      type: "reading_pages";
      pages: Array<{
        url: string;
        label: string;
        status: "pending" | "ok" | "thin" | "failed";
      }>;
    }
  | {
      type: "matching_progress";
      completed: number;
      total: number;
    }
  | {
      type: "result";
      opportunities: OpportunityItem[];
      sources: SourceReport[];
      meta: {
        totalExtracted: number;
        expiredDropped: number;
        pagesRead: number;
        queriesRun: number;
      };
    }
  | {
      type: "error";
      message: string;
    };
