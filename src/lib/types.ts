/** Where an opportunity came from. Add a value here when you add a source connector. */
export type SourceId = "grants.gov" | "dhs-apfs" | "doe-exchange" | "doe-sc" | "energywerx" | "sam.gov" | "manual";

/**
 * Decision pipeline. Each opportunity moves left to right; "declined" and
 * "not_awarded" are terminal.
 */
export const STAGES = [
  "new",
  "screening",
  "internal_review",
  "go",
  "drafting",
  "submitted",
  "awarded",
  "not_awarded",
  "declined",
] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABELS: Record<Stage, string> = {
  new: "New",
  screening: "Screening",
  internal_review: "Internal review",
  go: "Go",
  drafting: "Drafting",
  submitted: "Submitted",
  awarded: "Awarded",
  not_awarded: "Not awarded",
  declined: "No-go",
};

/** Result of one deterministic decision criterion. "unknown" means the notice did not say. */
export type CriterionStatus = "pass" | "fail" | "unknown";

export interface CriterionResult {
  id: "lead_eligible" | "no_cash_match" | "indirect_costs" | "operating_expenses" | "open_solicitation";
  label: string;
  status: CriterionStatus;
  evidence: string;
}

export interface Screening {
  /** 0-100 keyword/criteria score computed without an LLM. */
  preScore: number;
  /** Signals from the Forge profile that matched, e.g. "OT/ICS". */
  signals: string[];
  criteria: CriterionResult[];
  /** Hard blockers that rule Forge out in any role (e.g. invitation only). */
  blockers: string[];
  /**
   * Whether Forge can be the lead applicant. Forge does not have to lead:
   * "partner" means Forge joins an eligible lead as partner or subrecipient.
   */
  leadRole: "lead" | "partner" | "unclear";
  leadReason: string;
  /** Data quality warnings, e.g. an implausible deadline. */
  warnings: string[];
}

/** Claude's evaluation, mirroring the sections of the sample grant report. */
export interface Evaluation {
  /** 1-10, same scale as the sample report. */
  score: number;
  tier: "strong" | "good" | "possible" | "poor";
  whyItFits: string;
  proposedProject: string;
  targetClients: string;
  recommendedPartners: string[];
  whyForgeQualifies: string;
  risks: string[];
  /** Claude's read of Forge's role: lead applicant, partner/subrecipient, or either. */
  forgeRole?: "lead" | "partner" | "either";
  roleRationale?: string;
  model: string;
  evaluatedAt: string;
}

/** A previously funded award under the same program, from a public award database. */
export interface PastAward {
  id: string;
  title: string;
  recipient: string | null;
  amount: number | null;
  startDate: string | null;
  program: string | null;
  /** Public award record (NSF award page or USAspending award page). */
  url: string;
  /** Project abstract when the source publishes one (NSF), trimmed. */
  abstract: string | null;
}

export interface PastAwards {
  source: "NSF Award Search" | "USAspending.gov";
  /** How the awards were matched, in plain words, including caveats. */
  method: string;
  /** Link to the full search on the source site. */
  searchUrl: string;
  awards: PastAward[];
  fetchedAt: string;
}

export interface Opportunity {
  /** Stable id, prefixed by source: "grants.gov:361238". */
  id: string;
  source: SourceId;
  sourceUrl: string | null;
  number: string | null;
  title: string;
  agency: string | null;
  agencyCode: string | null;
  description: string | null;
  eligibilityText: string | null;
  /** Grants.gov funding-instrument codes: G grant, CA cooperative agreement, PC procurement contract, O other. */
  fundingInstruments?: string[];
  /** Funding vehicle labels, e.g. ["SBIR", "Grant"]. See screening/mechanism.ts. */
  mechanisms?: string[];
  /** Assistance Listing (CFDA) numbers, e.g. ["47.076"]. */
  assistanceListings?: string[];
  pastAwards?: PastAwards | null;
  /** grants.gov: "True"/"False"; null when the source does not say. */
  costSharing: boolean | null;
  awardFloor: number | null;
  awardCeiling: number | null;
  estimatedFunding: number | null;
  expectedAwards: number | null;
  postedDate: string | null;
  /** Submission deadline (ISO). */
  closeDate: string | null;
  status: "posted" | "forecasted" | "closed" | "unknown";
  fetchedAt: string;

  screening: Screening | null;
  evaluation: Evaluation | null;

  /** Notice documents found for this listing (NOFO, solicitation, templates), from attachments and linked pages. */
  documents?: NoticeDoc[];
  /** Text read from the notice documents (NOFO first), trimmed; used for screening, scoring and categories. */
  noticeText?: string | null;
  /** When the scan last looked for notice documents. */
  noticeCheckedAt?: string | null;
  /** Hints from the source for finding the notice (attachments and links); not shown. */
  noticeHints?: NoticeHints | null;
  /** The same opportunity found under another listing or source (kept here instead of a duplicate entry). */
  alsoListedAt?: AlsoListed[];
  /** Source revision marker, to notice when a listing is modified. */
  sourceRevision?: string | null;
  /** What changed in the source listing on the latest refresh, newest first. */
  changes?: { at: string; what: string }[];
  /** Set when the listing or its notice changed enough that Claude should score it again. */
  reevaluate?: string | null;
  /** Facts Claude read from the notice documents and filled in where the listing left them blank. */
  noticeFacts?: Record<string, unknown> | null;
  /** What the posting agency's own site says about this opportunity (see sources/agency.ts). */
  agencyCheck?: AgencyCheck | null;

  /** Forge's own decision tracking. */
  stage: Stage;
  /** Internal go/no-go review date (ISO). Defaults to closeDate minus internalReviewLeadDays. */
  internalReviewDate: string | null;
  owner: string | null;
  notes: string;
  updatedAt: string;
}

/** A notice document (NOFO, solicitation, template) found for a listing. */
export interface NoticeDoc {
  name: string;
  url: string;
  kind: "pdf" | "docx" | "html" | "text" | "other";
  /** notice = the NOFO or solicitation itself; template/form = application materials; other = anything else. */
  role: "notice" | "template" | "form" | "other";
  /** How it was found: an attachment on the listing, a link from the listing, a link on a linked page, or the posting agency's own site. */
  from: "attachment" | "link" | "page" | "agency";
  pages?: number | null;
  /** Characters of text read (0 when not downloaded, e.g. templates). */
  chars: number;
  fetchedAt: string;
  error?: string;
}

/** The result of looking a listing up on the posting agency's own website. */
export interface AgencyCheck {
  checkedAt: string;
  /** "scan" = checked automatically (NSF, NIH); "claude" = checked by the scan session on the agency's site. */
  by: "scan" | "claude";
  /** How it was checked, e.g. "NSF solicitation page", "NIH Guide search", "web search of energy.gov". */
  method: string;
  /** The agency's site, e.g. "nsf.gov". */
  site: string;
  agencyName: string;
  /** The agency's own page for this opportunity. */
  url: string | null;
  /** active = open on the agency's site; archived = replaced or withdrawn; closed = past its deadline or expired;
   *  forecast = announced, not yet open; not_found = not on the agency's site; unreachable = the site couldn't be read. */
  status: "active" | "archived" | "closed" | "forecast" | "not_found" | "unreachable" | "unknown";
  /** What the agency's page says, in a sentence. */
  statusText: string;
  /** When the agency names a newer version that replaces this one. */
  latestVersion?: { number: string; url: string | null } | null;
  /** Due dates as the agency states them. */
  deadlineText?: string | null;
  /** Where the agency's site differs from the listing (deadline, amounts, eligibility, status). */
  differences?: string[];
  /** The notice and supporting documents on the agency's site. */
  documents?: NoticeDoc[];
  /** The agency's own short description, when it has one. */
  summary?: string | null;
  /** The listing's sourceRevision when checked, to recheck after the listing changes. */
  sourceRevision?: string | null;
}

export interface NoticeHints {
  attachments: { name: string; url: string; description?: string; folder?: string }[];
  links: string[];
}

export interface AlsoListed {
  source: string;
  id: string;
  url: string | null;
  number: string | null;
  title: string;
  /** The posting office as that source names it (DOE eXCHANGE names the office; Grants.gov often only the contracting site). */
  agency?: string | null;
  reason: string;
  seenAt: string;
}
