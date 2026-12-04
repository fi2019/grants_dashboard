/**
 * DOE Office of Science funding opportunities (https://science.osti.gov/Funding-Opportunities;
 * the full open list is https://science.osti.gov/grants/FOAs/Open). Public HTML, no key.
 * Each card links the NOFO PDF (and a Part 2), so the scan can read the notice directly.
 * DOE National Laboratory announcements ("LAB 27-xxxx") are open only to DOE labs and are skipped.
 */
import type { Opportunity } from "../types";
import type { FetchOptions, SourceResult } from "./types";
import { htmlToText } from "./doe-exchange";

export const SC_PAGE = "https://science.osti.gov/Funding-Opportunities";
const OPEN_LIST = "https://science.osti.gov/grants/FOAs/Open";
const BASE = "https://science.osti.gov";

const abs = (u: string) => u.startsWith("http") ? u : BASE + (u.startsWith("/") ? u : "/" + u);
const clean = (s: string) => htmlToText(s).replace(/\s+/g, " ").trim();

/** "1/12/2027 11:59:00 PM" (Eastern) -> ISO. */
export function scDate(s: string): string | null {
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM))?/i);
  if (!m) return null;
  let h = m[4] ? Number(m[4]) % 12 : 23, min = m[5] ? Number(m[5]) : 59;
  if (m[6]?.toUpperCase() === "PM") h += 12;
  const month = Number(m[1]);
  const offset = month >= 3 && month <= 11 ? "-04:00" : "-05:00";
  const d = new Date(`${m[3]}-${String(month).padStart(2, "0")}-${m[2].padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}:00${offset}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export interface ScCard { title: string; number: string; pdf: string | null; posted: string | null; close: string | null; notes: string[]; links: { name: string; url: string }[] }

export function parseScOpen(html: string): ScCard[] {
  const out: ScCard[] = [];
  for (const block of html.split(/<article class="article_preview funding_preview/).slice(1)) {
    const art = block.split("</article>")[0];
    const a = art.match(/<h3 class="title">\s*<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    const num = art.match(/Announcement Number:\s*<\/span>\s*([^<]+)/);
    if (!a || !num) continue;
    const field = (cls: string) => clean(art.match(new RegExp(`class="${cls}"[^>]*>[\\s\\S]*?<\\/span>([\\s\\S]*?)<\\/div>`))?.[1] ?? "");
    const notesHtml = art.match(/class="funding_notes"[^>]*>([\s\S]*)$/)?.[1] ?? "";
    const links = [...notesHtml.matchAll(/<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => ({ name: clean(m[2]), url: abs(m[1].replace(/&amp;/g, "&")) }))
      .filter((l) => !/Leaving-Office-of-Science/.test(l.url) || /url=/.test(l.url));
    const notes = [...notesHtml.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => clean(m[1])).filter(Boolean);
    // "DE-FOA-0003612 (updated April 20, 2026)": keep the number; the note goes with the other notes.
    const rawNum = clean(num[1]), numOnly = rawNum.match(/^(DE-FOA-\d{7}|LAB \d{2}-\d+|[A-Z]{2,}[\w -]*?\d[\w-]*)/)?.[1] ?? rawNum;
    if (rawNum !== numOnly) notes.unshift(rawNum.slice(numOnly.length).replace(/^[\s(]+|[)\s]+$/g, "").replace(/^./, (x) => x.toUpperCase()));
    out.push({ title: clean(a[2]), number: numOnly, pdf: /\.pdf/i.test(a[1]) ? abs(a[1].replace(/&amp;/g, "&")) : null,
      posted: scDate(field("funding_postdate")), close: scDate(field("funding_closedate")), notes, links });
  }
  return out;
}

export function scOpportunity(c: ScCard, now: string): Opportunity {
  return {
    id: `doe-sc:${c.number}`,
    source: "doe-sc",
    sourceUrl: c.pdf ?? SC_PAGE,
    number: c.number,
    title: c.title,
    agency: "Department of Energy – Office of Science",
    agencyCode: "DOE",
    description: [`DOE Office of Science funding opportunity ${c.number}.`, ...c.notes.map((n) => `• ${n}`)].join("\n"),
    eligibilityText: null,
    fundingInstruments: [],
    costSharing: null,
    awardFloor: null, awardCeiling: null, estimatedFunding: null, expectedAwards: null,
    postedDate: c.posted,
    closeDate: c.close,
    status: "posted",
    fetchedAt: now,
    noticeHints: { attachments: c.pdf ? [{ name: `${c.number} NOFO`, url: c.pdf }] : [], links: c.links.filter((l) => /\.pdf/i.test(l.url)).map((l) => l.url) },
    screening: null, evaluation: null, stage: "new", internalReviewDate: null, owner: null, notes: "", updatedAt: now,
  };
}

export async function fetchDoeScience(_opts?: FetchOptions): Promise<SourceResult> {
  try {
    const res = await fetch(OPEN_LIST, { headers: { "User-Agent": "ForgeGrantsScanner/1.0", Accept: "text/html" }, cache: "no-store" });
    if (!res.ok) return { source: "doe-sc", opportunities: [], errors: [`DOE Office of Science: HTTP ${res.status}`] };
    const cards = parseScOpen(await res.text()).filter((c) => !/^LAB\b/i.test(c.number));
    const now = new Date().toISOString();
    return { source: "doe-sc", opportunities: cards.map((c) => scOpportunity(c, now)), errors: cards.length ? [] : ["DOE Office of Science: no announcements found (the page layout may have changed)"] };
  } catch (e) {
    return { source: "doe-sc", opportunities: [], errors: [`DOE Office of Science: ${(e as Error).message}`] };
  }
}
