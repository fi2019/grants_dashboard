/**
 * Duplicate detection across sources and the team's own records.
 *
 * The same opportunity can appear as a Grants.gov listing, a DHS forecast, an agency page, an
 * opportunity someone added by hand, or an imported record. These rules decide when two records
 * are the same opportunity, so the scan links them instead of adding a second entry.
 */
export interface DupRecord {
  id: string;
  number?: string | null;
  title: string;
  agency?: string | null;
  closeDate?: string | null;
  /** Listing page, notice documents and other addresses known for the record. */
  urls?: (string | null | undefined)[];
  /** "store" for scanned listings, "manual" for records the team added or imported. */
  kind?: "store" | "manual";
}

export interface DupMatch { id: string; kind: "store" | "manual"; reason: string }

export const normNumber = (s: string | null | undefined) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

const STOP = new Set("the and for of to in a an on with by from at or fy program programs funding opportunity notice announcement grant grants".split(" "));
export function titleTokens(t: string): Set<string> {
  return new Set(String(t).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 1 && !STOP.has(w)));
}
export function titleSimilarity(a: string, b: string): number {
  const A = titleTokens(a), B = titleTokens(b);
  if (!A.size || !B.size) return 0;
  let both = 0; for (const w of A) if (B.has(w)) both++;
  return both / (A.size + B.size - both);
}
const normUrl = (u: string) => u.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/[#?].*$/, "").replace(/\/$/, "").toLowerCase();
/** Addresses that identify a whole site or a search page, not one opportunity. */
const GENERIC_URL = /^(www\.)?(grants\.gov|sam\.gov|apfs-cloud\.dhs\.gov|[^/]+)(\/(search[^/]*|forecast|opportunities|funding|grants)?)?$/i;

/** Addresses that identify one notice: a document file, a Grants.gov attachment or listing, a SAM.gov notice. */
const SPECIFIC_URL = /\.(pdf|docx?)$|grantsws\/rest\/opportunity\/att\/download\/\d+|grants\.gov\/search-results-detail\/\d+|sam\.gov\/(opp|workspace\/contract\/opp)\/[0-9a-f]{16,}/i;
const agencyKey = (a: string | null | undefined) => String(a ?? "").toLowerCase().replace(/^(u\.?s\.?|united states)\s+/, "").replace(/^department of (the )?/, "").replace(/[^a-z]/g, "").slice(0, 10);
const sameDay = (a?: string | null, b?: string | null) => Boolean(a && b && a.slice(0, 10) === b.slice(0, 10));

/**
 * Is `o` the same opportunity as one in `pool`? In order:
 * 1. the same notice number (5+ characters once spaces and dashes are dropped);
 * 2. a shared specific address: a notice document (PDF, Word, a Grants.gov attachment) or a single listing page
 *    (Grants.gov or SAM.gov). Other web pages count only when deadlines and numbers don't conflict, since a
 *    program page often stays the same from year to year. An address several records share never counts;
 * 3. very similar titles from the same agency with the same deadline (or no deadline on one side),
 *    unless both carry different notice numbers (yearly repeats of a program have new numbers).
 */
export function findDuplicate(o: DupRecord, pool: DupRecord[]): DupMatch | null {
  const num = normNumber(o.number);
  const urls = new Set((o.urls ?? []).filter((u): u is string => Boolean(u)).map(normUrl).filter((u) => !GENERIC_URL.test(u)));
  for (const p of pool) {
    if (p.id === o.id) continue;
    if (num.length >= 5 && normNumber(p.number) === num) return { id: p.id, kind: p.kind ?? "store", reason: `same notice number (${o.number})` };
  }
  if (urls.size) {
    // Addresses used by more than one record in the pool are shared pages (a forecast list, an agency's program page).
    const uses = new Map<string, number>();
    for (const p of pool) for (const u of new Set((p.urls ?? []).filter((x): x is string => Boolean(x)).map(normUrl))) uses.set(u, (uses.get(u) ?? 0) + 1);
    for (const p of pool) {
      if (p.id === o.id) continue;
      const hit = (p.urls ?? []).filter((u): u is string => Boolean(u)).map(normUrl).find((u) => urls.has(u) && (uses.get(u) ?? 0) < 2);
      if (!hit) continue;
      if (SPECIFIC_URL.test(hit)) return { id: p.id, kind: p.kind ?? "store", reason: "same notice document or page" };
      const pn = normNumber(p.number);
      if (num.length >= 5 && pn.length >= 5 && pn !== num) continue;
      if (o.closeDate && p.closeDate && !sameDay(o.closeDate, p.closeDate)) continue;
      if (!o.closeDate !== !p.closeDate) continue;
      return { id: p.id, kind: p.kind ?? "store", reason: "same notice page" };
    }
  }
  for (const p of pool) {
    if (p.id === o.id) continue;
    const pn = normNumber(p.number);
    if (num.length >= 5 && pn.length >= 5 && pn !== num) continue;
    const ak = agencyKey(o.agency), pk = agencyKey(p.agency);
    if (ak && pk && ak !== pk && !ak.startsWith(pk.slice(0, 5)) && !pk.startsWith(ak.slice(0, 5))) continue;
    if (o.closeDate && p.closeDate && !sameDay(o.closeDate, p.closeDate)) continue;
    if (titleSimilarity(o.title, p.title) >= 0.85) return { id: p.id, kind: p.kind ?? "store", reason: "same title and agency" };
  }
  return null;
}
