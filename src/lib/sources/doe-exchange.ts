/**
 * DOE eXCHANGE (https://exchange.energy.gov/), DOE's consolidated funding-opportunity system
 * (ARPA-E, CMEI/former EERE, OE, CESER, OTC, Indian Energy and others; the old eere-exchange and
 * infrastructure-exchange sites now redirect here).
 *
 * The public home page embeds every announcement as JSON (`dbFOAList`, plus topic deadlines in
 * `dbfoaListDetails`), so no login or API key is needed. It is a large page (about 25 MB).
 *
 * eXCHANGE is a priority source: DOE often posts here first (notices of intent, RFIs, teaming
 * partner lists) and its status is the authoritative one for DOE announcements. Teaming Partner
 * Lists are attached to the announcement they name, since they are where teams form.
 */
import type { Opportunity } from "../types";
import type { FetchOptions, SourceResult } from "./types";
import { condenseNotice } from "./documents";

export const EXCHANGE_HOME = "https://exchange.energy.gov/";
const LIST_URL = "https://exchange.energy.gov/Default.aspx";
export const exchangeUrl = (foaId: string) => `https://exchange.energy.gov/Default.aspx?foaId=${foaId}`;
export const teamingUrl = (foaId: string) => `https://exchange.energy.gov/TeamingPartners.aspx?foaid=${foaId}`;

/** Announcement types worth tracking. Lab calls are for DOE national labs only. */
const KEEP_TYPES = /Notice Of Funding Opportunity|Notice of Intent|Request for Information|Funding Opportunity Announcement|Prize|Challenge/i;

export interface ExchangeFoa {
  FoaId: string; FoaNumber: string; FoaTitle: string; Description?: string | null; FOATypeName?: string | null;
  OrganizationName?: string | null; SubProgramOfficeName?: string | null; TechOfficeName?: string | null;
  AnnouncementStatus?: string | null; ApprovedForPublicDate?: string | null; CreatedDate?: string | null; ModifiedDate?: string | null;
  FundingActivityCategoryName?: string | null; FAQUrl?: string | null;
}
export interface ExchangeTopic {
  FoaId: string; TopicName?: string | null; ConceptPaperUpldDeadline?: string | null; FullAppSubmissionDeadline?: string | null;
  SubmissionRegistrationDeadline?: string | null; RenewalPhaseSubmissionDeadline?: string | null; AnnouncementStatus?: string | null;
}
export interface ExchangeData { foas: ExchangeFoa[]; topics: ExchangeTopic[]; organizations: { Name: string; FullName: string }[] }

/** Read a `const <name> = [...]` JSON array from the page script. */
function readArray(html: string, name: string): unknown[] {
  const marker = `const ${name} = `;
  const i = html.indexOf(marker);
  if (i < 0) return [];
  let depth = 0, inStr = false, esc = false;
  const start = i + marker.length;
  for (let j = start; j < html.length; j++) {
    const ch = html[j];
    if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === "[" || ch === "{") depth++;
    else if (ch === "]" || ch === "}") { depth--; if (depth === 0) return JSON.parse(html.slice(start, j + 1)); }
  }
  return [];
}

/** The lists use .NET reference preservation ($id / $ref); keep the full records once each. */
const dedupeRefs = <T extends { FoaId?: string }>(xs: unknown[]): T[] => {
  const seen = new Set<string>(), out: T[] = [];
  for (const x of xs as (T & { $ref?: string })[]) {
    if (!x || x.$ref || !x.FoaId) continue;
    const key = JSON.stringify([x.FoaId, (x as { TopicName?: string }).TopicName ?? ""]);
    if (seen.has(key)) continue;
    seen.add(key); out.push(x);
  }
  return out;
};

export function parseExchangePage(html: string): ExchangeData {
  return {
    foas: dedupeRefs<ExchangeFoa>(readArray(html, "dbFOAList")).filter((f) => f.FoaNumber),
    topics: dedupeRefs<ExchangeTopic>(readArray(html, "dbfoaListDetails")),
    organizations: readArray(html, "dbOrganizations") as { Name: string; FullName: string }[],
  };
}

/** eXCHANGE times are Eastern local time without a zone. */
export function easternIso(s: string | null | undefined): string | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return null;
  const month = Number(s.slice(5, 7));
  const offset = month >= 4 && month <= 10 ? "-04:00" : month === 3 || month === 11 ? "-04:00" : "-05:00";
  const d = new Date(`${s.slice(0, 19)}${offset}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export const htmlToText = (h: string | null | undefined) => (h ?? "")
  .replace(/<\s*br\s*\/?>/gi, "\n").replace(/<\/(p|li|h\d|div)>/gi, "\n").replace(/<li[^>]*>/gi, "• ").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&rsquo;|&lsquo;/g, "'").replace(/&ldquo;|&rdquo;/g, '"').replace(/&mdash;/g, "—").replace(/&ndash;/g, "–")
  .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();

const fmt = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-US", { month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET" : null;

/** "Open" in eXCHANGE; NOIs and RFIs are announcements of what is coming, so they are forecasts here. */
export function statusOf(f: ExchangeFoa): Opportunity["status"] {
  const st = (f.AnnouncementStatus ?? "").toLowerCase();
  if (st === "archived" || st === "closed") return "closed";
  if (st !== "open") return "unknown";
  return /Notice Of Funding Opportunity|Funding Opportunity Announcement|Prize|Challenge/i.test(f.FOATypeName ?? "") ? "posted" : "forecasted";
}

export function toOpportunity(f: ExchangeFoa, topics: ExchangeTopic[], teaming: ExchangeFoa[], orgs: Map<string, string>, now: string): Opportunity {
  const mine = topics.filter((t) => t.FoaId === f.FoaId);
  const fullDue = mine.map((t) => easternIso(t.FullAppSubmissionDeadline)).filter((x): x is string => Boolean(x)).sort();
  const conceptDue = mine.map((t) => easternIso(t.ConceptPaperUpldDeadline)).filter((x): x is string => Boolean(x)).sort();
  // RFIs and some NOFOs (ARPA-E) give only a concept paper / response deadline: that is the date to act by.
  const close = fullDue.at(-1) ?? conceptDue.at(-1) ?? null;
  const office = [orgs.get(f.OrganizationName ?? "") ?? f.OrganizationName, f.SubProgramOfficeName && f.SubProgramOfficeName !== "None" ? f.SubProgramOfficeName : null, f.TechOfficeName && f.TechOfficeName !== "None" ? f.TechOfficeName : null].filter(Boolean).join(" · ");
  const topicLines = mine.filter((t) => t.TopicName && t.TopicName !== "General Topic" && t.TopicName !== "TBD").map((t) => {
    const cp = fmt(easternIso(t.ConceptPaperUpldDeadline)), fa = fmt(easternIso(t.FullAppSubmissionDeadline));
    return `• ${t.TopicName}${cp ? ` (concept paper due ${cp})` : ""}${fa ? ` (full application due ${fa})` : ""}`;
  });
  const lines = [
    `${f.FOATypeName ?? "Announcement"} on DOE eXCHANGE${office ? ` from ${office}` : ""}.`,
    conceptDue.length ? `Concept papers due ${fmt(conceptDue[0])}.` : "",
    close ? `Full applications due ${fmt(close)}.` : "",
    topicLines.length ? `Topics:\n${topicLines.join("\n")}` : "",
    teaming.length ? `Teaming Partner List${teaming.length > 1 ? "s" : ""} on eXCHANGE: ${teaming.map((t) => `${t.FoaTitle} (${teamingUrl(t.FoaId)})`).join("; ")}` : "",
    f.FundingActivityCategoryName ? `Category: ${f.FundingActivityCategoryName}.` : "",
    "",
    htmlToText(f.Description),
  ].filter((x, i, a) => x !== "" || (i > 0 && a[i - 1] !== ""));
  const posted = easternIso(f.ApprovedForPublicDate) ?? easternIso(f.CreatedDate);
  return {
    id: `doe-exchange:${f.FoaNumber}`,
    source: "doe-exchange",
    sourceUrl: exchangeUrl(f.FoaId),
    number: f.FoaNumber,
    title: f.FoaTitle.replace(/\s+/g, " ").trim(),
    agency: `Department of Energy${f.OrganizationName ? ` – ${orgs.get(f.OrganizationName) ?? f.OrganizationName}` : ""}`,
    agencyCode: "DOE",
    description: lines.join("\n").slice(0, 20000),
    eligibilityText: null,
    fundingInstruments: [],
    costSharing: null,
    awardFloor: null,
    awardCeiling: null,
    estimatedFunding: null,
    expectedAwards: null,
    postedDate: posted,
    closeDate: close,
    status: statusOf(f),
    fetchedAt: now,
    sourceRevision: f.ModifiedDate ?? null,
    // No notice links: the eXCHANGE page is one 25 MB page for every announcement, and its documents load in the browser.
    noticeHints: { attachments: [], links: [] },
    ...(htmlToText(f.Description).length > 500 ? { noticeText: condenseNotice(htmlToText(f.Description)), noticeCheckedAt: now,
      documents: [{ name: `${f.FoaNumber} on DOE eXCHANGE`, url: exchangeUrl(f.FoaId), kind: "html" as const, role: "notice" as const, from: "link" as const, pages: null, chars: htmlToText(f.Description).length, fetchedAt: now },
        ...teaming.map((t) => ({ name: `Teaming Partner List: ${t.FoaTitle}`.slice(0, 200), url: teamingUrl(t.FoaId), kind: "html" as const, role: "other" as const, from: "link" as const, pages: null, chars: 0, fetchedAt: now }))] } : {}),
    screening: null,
    evaluation: null,
    stage: "new",
    internalReviewDate: null,
    owner: null,
    notes: "",
    updatedAt: now,
  };
}

/** Teaming Partner Lists name the announcement they are for ("…for NOFO DE-FOA-0003641", "…DE-FOA-0003648: …"). */
export function teamingFor(foas: ExchangeFoa[]): Map<string, ExchangeFoa[]> {
  const m = new Map<string, ExchangeFoa[]>();
  for (const t of foas.filter((f) => /Teaming Partner List/i.test(f.FOATypeName ?? "") && f.AnnouncementStatus === "Open")) {
    for (const num of new Set(`${t.FoaTitle} ${t.Description ?? ""}`.match(/DE-FOA-\d{7}/g) ?? [])) m.set(num, [...(m.get(num) ?? []), t]);
  }
  return m;
}

/**
 * eXCHANGE leaves some announcements "Open" long after they lapse (2023 notices of intent, RFIs whose
 * response date passed). Keep one only if its last deadline is still ahead or, with no deadline at all,
 * it was posted within the last year.
 */
export function isCurrent(o: Pick<Opportunity, "closeDate" | "postedDate">, nowMs: number): boolean {
  if (o.closeDate) return Date.parse(o.closeDate) >= nowMs - 86_400_000;
  return !o.postedDate || Date.parse(o.postedDate) >= nowMs - 365 * 86_400_000;
}

export function exchangeOpportunities(data: ExchangeData, now: string): Opportunity[] {
  const orgs = new Map(data.organizations.map((o) => [o.Name, o.FullName]));
  const teams = teamingFor(data.foas);
  const nowMs = Date.parse(now);
  return data.foas
    .filter((f) => f.AnnouncementStatus === "Open" && KEEP_TYPES.test(f.FOATypeName ?? "") && !/^DE-LC-/i.test(f.FoaNumber))
    .map((f) => toOpportunity(f, data.topics, teams.get(f.FoaNumber) ?? [], orgs, now))
    .filter((o) => isCurrent(o, nowMs));
}

let cache: { at: number; data: Promise<ExchangeData> } | null = null;
/** The eXCHANGE list, cached for an hour (the scan and the agency check share one download). */
export function loadExchange(): Promise<ExchangeData> {
  if (cache && Date.now() - cache.at < 3_600_000) return cache.data;
  const data = (async () => {
    const res = await fetch(LIST_URL, { headers: { "User-Agent": "ForgeGrantsScanner/1.0", Accept: "text/html" }, cache: "no-store" });
    if (!res.ok) throw new Error(`DOE eXCHANGE: HTTP ${res.status}`);
    const d = parseExchangePage(await res.text());
    if (!d.foas.length) throw new Error("DOE eXCHANGE: no announcements found on the page (the page layout may have changed)");
    return d;
  })();
  cache = { at: Date.now(), data };
  data.catch(() => { cache = null; });
  return data;
}

export async function fetchDoeExchange(_opts?: FetchOptions): Promise<SourceResult> {
  try {
    const data = await loadExchange();
    return { source: "doe-exchange", opportunities: exchangeOpportunities(data, new Date().toISOString()), errors: [] };
  } catch (e) {
    return { source: "doe-exchange", opportunities: [], errors: [(e as Error).message] };
  }
}
