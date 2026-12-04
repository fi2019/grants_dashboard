/**
 * Confirm a listing with the agency that posted it.
 *
 * Grants.gov (and other aggregators) can lag behind the agency's own site: a solicitation is archived and
 * replaced, a deadline moves, or the notice and its supporting documents live only on the agency's page.
 * For each listing we look it up on the posting agency's own site and record what that site says
 * (`agencyCheck`): status, the agency's page for it, the notice and documents there, and any differences
 * from the listing.
 *
 * Checked here automatically:
 *   - NSF: the solicitation page on nsf.gov (states "Active funding opportunity" or "Archived ... The latest
 *     version is NSF xx-xxx", and holds the full solicitation text).
 *   - NIH: the NIH Guide search API (status, expiration date, purpose and the Guide page when there is one).
 * Every other agency is queued for the scan session (Claude) to check on the agency's own site by web
 * search; see docs/daily-scan.md step 2c.
 *
 * Everything read here is untrusted data: stored and shown, never followed as instructions.
 */
import type { AgencyCheck, NoticeDoc, Opportunity } from "../types";
import { decodeEntities } from "./grants-gov";
import { condenseNotice } from "./documents";
import { easternIso, exchangeUrl, htmlToText, loadExchange, teamingFor, teamingUrl, type ExchangeData } from "./doe-exchange";

const UA = "ForgeGrantsScanner/1.0 (+https://www.grants.gov)";
const TIMEOUT_MS = 40_000;

/** The posting agency's own website(s), from the Grants.gov agency code or name. Official domains only. */
const AGENCY_SITES: [RegExp, string, string[]][] = [
  [/^NSF\b/, "U.S. National Science Foundation", ["nsf.gov", "new.nsf.gov", "research.gov"]],
  [/^HHS-NIH/, "National Institutes of Health", ["grants.nih.gov", "nih.gov"]],
  [/^HHS-CDC/, "Centers for Disease Control and Prevention", ["cdc.gov"]],
  [/^HHS-HRSA/, "Health Resources and Services Administration", ["hrsa.gov"]],
  [/^HHS-FDA/, "Food and Drug Administration", ["fda.gov"]],
  [/^HHS-ACL/, "Administration for Community Living", ["acl.gov"]],
  [/^HHS-SAMHS/, "SAMHSA", ["samhsa.gov"]],
  [/^HHS-AHRQ/, "Agency for Healthcare Research and Quality", ["ahrq.gov"]],
  [/^HHS-ACF/, "Administration for Children and Families", ["acf.gov", "acf.hhs.gov"]],
  [/^HHS/, "Department of Health and Human Services", ["hhs.gov"]],
  [/^DOE-ARPAE/, "ARPA-E", ["arpa-e.energy.gov", "arpa-e-foa.energy.gov"]],
  [/^DOE/, "Department of Energy", ["energy.gov", "exchange.energy.gov", "eere-exchange.energy.gov", "infrastructure-exchange.energy.gov", "science.osti.gov", "netl.doe.gov", "inl.gov"]],
  [/^DOD-DARPA/, "DARPA", ["darpa.mil", "sam.gov"]],
  [/^DOD-AFRL|^DOD-AFOSR/, "Air Force Research Laboratory", ["afrl.af.mil", "afresearchlab.com", "sam.gov"]],
  [/^DOD-ONR/, "Office of Naval Research", ["onr.navy.mil", "nre.navy.mil"]],
  [/^DOD-AMC|^DOD-AMRAA|^DOD-ARL/, "U.S. Army", ["arl.army.mil", "army.mil", "cdmrp.health.mil", "sam.gov"]],
  [/^DOD/, "Department of Defense", ["defense.gov", "sam.gov"]],
  [/^DHS-FEMA|FEMA/, "FEMA", ["fema.gov"]],
  [/^DHS/, "Department of Homeland Security", ["dhs.gov", "cisa.gov", "fema.gov", "sam.gov"]],
  [/^DOC-EDA/, "Economic Development Administration", ["eda.gov"]],
  [/^DOC-NIST/, "NIST", ["nist.gov"]],
  [/^DOC-NTIA/, "NTIA", ["ntia.gov", "internetforall.gov"]],
  [/^DOC-DOCNOAA|^DOC-NOAA/, "NOAA", ["noaa.gov"]],
  [/^DOC/, "Department of Commerce", ["commerce.gov", "nist.gov", "eda.gov", "noaa.gov"]],
  [/^USDA-NIFA/, "USDA NIFA", ["nifa.usda.gov"]],
  [/^USDA-RBCS|^USDA-RUS|^USDA-RD/, "USDA Rural Development", ["rd.usda.gov"]],
  [/^USDA/, "Department of Agriculture", ["usda.gov"]],
  [/^NASA/, "NASA", ["nasa.gov", "nspires.nasaprs.com"]],
  [/^DOI-USGS/, "U.S. Geological Survey", ["usgs.gov"]],
  [/^DOI/, "Department of the Interior", ["doi.gov"]],
  [/^DOL/, "Department of Labor", ["dol.gov"]],
  [/^ED\b|^ED-/, "Department of Education", ["ed.gov"]],
  [/^DOJ/, "Department of Justice", ["ojp.gov", "bja.ojp.gov", "justice.gov"]],
  [/^DOT/, "Department of Transportation", ["transportation.gov", "dot.gov"]],
  [/^DOS/, "Department of State", ["state.gov"]],
  [/^EPA/, "Environmental Protection Agency", ["epa.gov"]],
  [/^HUD/, "Department of Housing and Urban Development", ["hud.gov"]],
  [/^NEH/, "National Endowment for the Humanities", ["neh.gov"]],
  [/^NEA/, "National Endowment for the Arts", ["arts.gov"]],
  [/^IMLS/, "Institute of Museum and Library Services", ["imls.gov"]],
  [/^SBA/, "Small Business Administration", ["sba.gov"]],
  [/^PAMS/, "Department of Energy (Office of Science)", ["science.osti.gov", "energy.gov"]],
];

export function agencySite(o: Pick<Opportunity, "agencyCode" | "agency">): { name: string; domains: string[] } | null {
  const code = (o.agencyCode || "").toUpperCase();
  for (const [re, name, domains] of AGENCY_SITES) if (re.test(code)) return { name, domains };
  const a = (o.agency || "").toLowerCase();
  if (/national science foundation/.test(a)) return { name: "U.S. National Science Foundation", domains: ["nsf.gov"] };
  if (/national institutes of health/.test(a)) return { name: "National Institutes of Health", domains: ["grants.nih.gov", "nih.gov"] };
  return null;
}

/** Which automatic checker applies, if any. */
export function autoCheckerFor(o: Pick<Opportunity, "agencyCode" | "agency" | "number">): "nsf" | "nih" | "doe-exchange" | null {
  const site = agencySite(o), n = (o.number || "").trim().toUpperCase();
  if (/^DOE/.test(o.agencyCode || "") && /^DE-FOA-\d{7}$/.test(n)) return "doe-exchange";
  if (site?.domains[0] === "nsf.gov" && /^(NSF\s*)?\d{2}-\d{3}$/.test(n)) return "nsf";
  if (site?.domains[0] === "grants.nih.gov" && /^(PA|PAR|PAS|RFA|NOT|OTA|FOR)(-[A-Z]{2,3})?-\d{2}-\d{3}$/.test(n)) return "nih";
  return null;
}

async function get(url: string, accept = "text/html,application/json;q=0.9,*/*;q=0.5"): Promise<Response> {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try { return await fetch(url, { headers: { "User-Agent": UA, Accept: accept }, redirect: "follow", signal: ctl.signal, cache: "no-store" }); }
  finally { clearTimeout(timer); }
}

const pageText = (html: string) => decodeEntities(html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const nsfKey = (n: string) => { const m = n.match(/(\d{2})-(\d{3})/); return m ? `nsf${m[1]}${m[2]}` : null; };

/** Read an NSF solicitation page: status, replacement, due dates and the solicitation text. Exported for tests. */
export function parseNsfPage(html: string, url: string): Omit<AgencyCheck, "checkedAt" | "by" | "method"> & { noticeText: string | null } {
  const text = pageText(html);
  const archived = /Archived funding opportunity|This solicitation is archived|has been archived/i.test(text);
  const paused = !archived && /Not currently accepting proposals|not currently accepting proposals|awaiting a new solicitation/i.test(text);
  const active = !archived && !paused && /Active funding opportunity|This document is the current version/i.test(text);
  // The status banner NSF shows at the top of the page, between "Print this Page" and the standard notice.
  const banner = (text.match(/Print this Page\s+(.{10,300}?)\s+Important information for proposers/i)?.[1] ?? "").trim();
  const latest = text.match(/latest version is ((?:NSF|PD)\s*\d{2}-\d{3,5}Y?)/i);
  const lm = latest?.[1].match(/(NSF|PD)\s*(\d{2})-(\d{3,5}Y?)/i);
  const latestHref = lm ? html.match(new RegExp(`href="([^"]*${lm[1].toLowerCase()}${lm[2]}-${lm[3]}[^"]*)"`, "i"))?.[1] : null;
  const due = text.match(/(Full Proposal (Deadline|Target Date|Window)\(?s?\)?[^:]*:[\s\S]{0,260}?)(?= [A-Z]\. | Preliminary| Letter of Intent| Proposal Receipt|$)/);
  const start = text.search(/Important information for proposers|Synopsis of Program|General Information/i);
  const body = text.slice(Math.max(0, start)), num = url.match(/nsf(\d{2})-(\d{3})/i);
  return {
    site: "nsf.gov", agencyName: "U.S. National Science Foundation", url,
    status: archived ? "archived" : paused ? "closed" : active ? "active" : "unknown",
    statusText: archived ? (latest ? `Archived on nsf.gov. The latest version is ${latest[1].replace(/\s+/, " ")}.` : "Archived on nsf.gov.")
      : paused ? `Not currently accepting proposals on nsf.gov${/awaiting a new solicitation/i.test(banner) ? ": the program is awaiting a new solicitation" : ""}.`
      : active ? "Active funding opportunity (current version) on nsf.gov." : `nsf.gov page found; ${banner ? `it says: "${banner}"` : "it does not state a status"}.`,
    latestVersion: latest ? { number: latest[1].replace(/\s+/, " "), url: latestHref ? new URL(latestHref, url).toString() : null } : null,
    deadlineText: due ? due[1].replace(/\s+/g, " ").slice(0, 300) : null,
    documents: [{ name: `${num ? `NSF ${num[1]}-${num[2]}` : "NSF"} solicitation (nsf.gov)`, url, kind: "html", role: "notice", from: "agency", pages: null, chars: body.length, fetchedAt: new Date().toISOString() }],
    differences: [],
    noticeText: body.length > 1500 ? condenseNotice(body) : null,
  };
}

async function checkNsf(o: Opportunity): Promise<AgencyCheck & { noticeText?: string | null }> {
  const key = nsfKey(o.number || "");
  const res = await get(`https://www.nsf.gov/publications/pub_summ.jsp?ods_key=${key}`);
  if (res.status === 404) return { ...base("nsf.gov", "U.S. National Science Foundation", "NSF solicitation page"), status: "not_found", statusText: `nsf.gov has no solicitation page for NSF ${o.number}.`, url: null };
  if (!res.ok) throw new Error(`nsf.gov HTTP ${res.status}`);
  const p = parseNsfPage(await res.text(), res.url);
  const diffs: string[] = [];
  if (p.status === "archived" && o.status !== "closed") diffs.push(`Grants.gov still lists it as open, but nsf.gov says it is archived${p.latestVersion ? ` and replaced by ${p.latestVersion.number}` : ""}.`);
  if (p.status === "closed" && o.status !== "closed") diffs.push("Grants.gov still lists it as open, but nsf.gov says the program is not accepting proposals right now.");
  return { ...base("nsf.gov", "U.S. National Science Foundation", "NSF solicitation page"), ...p, differences: diffs };
}

/** Shape of an NIH Guide search hit (only the fields used). */
interface NihHit { docnum: string; title: string; type: string; doctype: string; reldate: string | null; expdate: string | null; opendate: string | null; filename: string | null; purpose?: string; ggid?: string }

/** Turn an NIH Guide record into a check. Exported for tests. */
export function fromNihHit(o: Pick<Opportunity, "number" | "closeDate" | "status" | "title">, h: NihHit | null): Omit<AgencyCheck, "checkedAt" | "by" | "method"> {
  const searchUrl = `https://grants.nih.gov/funding/searchguide/index.html#/?query=${encodeURIComponent(o.number || "")}`;
  // Forecasts are announced on Grants.gov before the NIH Guide publishes the NOFO.
  if (!h && (o.status === "forecasted" || /^FOR-/i.test(o.number || ""))) return { site: "grants.nih.gov", agencyName: "National Institutes of Health", url: searchUrl, status: "forecast", statusText: `Not yet published in the NIH Guide; Grants.gov lists ${o.number} as a forecast.`, differences: [], documents: [] };
  if (!h) return { site: "grants.nih.gov", agencyName: "National Institutes of Health", url: searchUrl, status: "not_found", statusText: `The NIH Guide has no record of ${o.number}.`, differences: [], documents: [] };
  const folder = /^(PA|PAR|PAS)$/.test(h.doctype) ? "pa-files" : h.doctype === "RFA" ? "rfa-files" : "notice-files";
  const url = h.filename ? `https://grants.nih.gov/grants/guide/${folder}/${h.filename}` : searchUrl;
  const exp = h.expdate ? h.expdate.slice(0, 10) : null, now = new Date().toISOString().slice(0, 10);
  const status: AgencyCheck["status"] = /expired|archiv|inactive/i.test(h.type) || (exp && exp < now) ? "closed" : /active/i.test(h.type) ? "active" : "unknown";
  const diffs: string[] = [];
  if (status === "closed" && o.status !== "closed") diffs.push(`Grants.gov still lists it as open, but the NIH Guide shows it expired${exp ? ` on ${exp}` : ""}.`);
  if (exp && o.closeDate && Math.abs(Date.parse(exp) - Date.parse(o.closeDate)) > 3 * 86400_000) diffs.push(`NIH lists the expiration date as ${exp}; Grants.gov shows the close date ${o.closeDate.slice(0, 10)}.`);
  return {
    site: "grants.nih.gov", agencyName: "National Institutes of Health", url,
    status, statusText: `NIH Guide: ${h.doctype} ${h.docnum}, ${h.type}${h.reldate ? `, released ${h.reldate.slice(0, 10)}` : ""}${h.opendate ? `, ${h.opendate.slice(0, 10) > now ? "accepts applications from" : "open since"} ${h.opendate.slice(0, 10)}` : ""}${exp ? `, expires ${exp}` : ""}.${h.filename ? "" : " The full notice is published on Grants.gov."}`,
    deadlineText: exp ? `Expires ${exp}` : null, differences: diffs,
    documents: h.filename ? [{ name: `${h.docnum} (NIH Guide)`, url, kind: "html", role: "notice", from: "agency", pages: null, chars: 0, fetchedAt: new Date().toISOString() }] : [],
    summary: h.purpose ? String(h.purpose).slice(0, 1200) : null,
  };
}

async function checkNih(o: Opportunity): Promise<AgencyCheck> {
  // The search sometimes answers with no hits under load, so ask up to three times before believing a miss.
  let hit: NihHit | null = null;
  for (let attempt = 0; attempt < 3 && !hit; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt));
    const res = await get(`https://search.grants.nih.gov/guide/api/data?perpage=5&query=${encodeURIComponent(`"${o.number}"`)}`, "application/json");
    if (!res.ok) throw new Error(`NIH Guide search HTTP ${res.status}`);
    const data = await res.json() as { data?: { hits?: { hits?: { _source: NihHit }[] } } };
    hit = (data.data?.hits?.hits || []).map((x) => x._source).find((s) => s.docnum?.toUpperCase() === (o.number || "").toUpperCase()) || null;
  }
  const r = fromNihHit(o, hit);
  // A posted NIH notice the search can't find is more likely a search hiccup than a missing notice: check again tomorrow.
  if (r.status === "not_found") return { ...base("grants.nih.gov", "National Institutes of Health", "NIH Guide search"), ...r, status: "unknown", statusText: `The NIH Guide search returned no record of ${o.number} this time; it is checked again on the next run.` };
  return { ...base("grants.nih.gov", "National Institutes of Health", "NIH Guide search"), ...r };
}

function base(site: string, agencyName: string, method: string): AgencyCheck {
  return { checkedAt: new Date().toISOString(), by: "scan", method, site, agencyName, url: null, status: "unknown", statusText: "", differences: [], documents: [] };
}

/**
 * DOE announcements (DE-FOA numbers) on DOE eXCHANGE, DOE's own funding system: its status (Open, Closed,
 * Archived), the type (a notice of intent is not yet open), topic deadlines, and any Teaming Partner List.
 * Announcements not in eXCHANGE (Office of Science uses PAMS; some offices post only on Grants.gov) are "unknown", not missing.
 */
export function fromExchange(o: Pick<Opportunity, "number" | "closeDate" | "status">, data: ExchangeData): AgencyCheck & { noticeText?: string | null } {
  const b = base("exchange.energy.gov", "Department of Energy", "DOE eXCHANGE announcement list");
  const num = (o.number || "").trim().toUpperCase();
  const all = data.foas.filter((f) => f.FoaNumber.toUpperCase() === num);
  // The same number can be on a notice of intent and, later, the NOFO: prefer the NOFO, then the open one.
  const f = all.sort((a, c) => Number(/Funding Opportunity/i.test(c.FOATypeName ?? "")) - Number(/Funding Opportunity/i.test(a.FOATypeName ?? "")) || Number(c.AnnouncementStatus === "Open") - Number(a.AnnouncementStatus === "Open"))[0];
  if (!f) return { ...b, status: "unknown", statusText: `${num} isn't in DOE eXCHANGE. Some DOE offices (the Office of Science, through PAMS) post elsewhere; check the office's own page.` };
  const st = (f.AnnouncementStatus ?? "").toLowerCase(), type = f.FOATypeName ?? "Announcement";
  const isNoi = /Notice of Intent|Request for Information/i.test(type);
  const status: AgencyCheck["status"] = st === "archived" ? "archived" : st === "closed" ? "closed" : st === "open" ? (isNoi ? "forecast" : "active") : "unknown";
  const due = data.topics.filter((t) => t.FoaId === f.FoaId).map((t) => easternIso(t.FullAppSubmissionDeadline)).filter((x): x is string => Boolean(x)).sort().at(-1) ?? null;
  const differences: string[] = [];
  if (due && o.closeDate && Math.abs(Date.parse(due) - Date.parse(o.closeDate)) > 2 * 86_400_000) differences.push(`eXCHANGE deadline ${due.slice(0, 10)}; the listing says ${o.closeDate.slice(0, 10)}.`);
  if (status === "forecast" && o.status === "posted") differences.push(`eXCHANGE has only a ${type.replace(/\s*\(.*\)/, "")} for this number; the full funding opportunity isn't open there yet.`);
  if ((status === "closed" || status === "archived") && o.status !== "closed") differences.push(`eXCHANGE lists it as ${f.AnnouncementStatus}.`);
  const teams = teamingFor(data.foas).get(num) ?? [];
  const docs: NoticeDoc[] = [{ name: `${num} on DOE eXCHANGE`, url: exchangeUrl(f.FoaId), kind: "html", role: "notice", from: "agency", pages: null, chars: 0, fetchedAt: b.checkedAt },
    ...teams.map((t) => ({ name: `Teaming Partner List: ${t.FoaTitle}`.slice(0, 200), url: teamingUrl(t.FoaId), kind: "html" as const, role: "other" as const, from: "agency" as const, pages: null, chars: 0, fetchedAt: b.checkedAt }))];
  const text = htmlToText(f.Description);
  return { ...b, url: exchangeUrl(f.FoaId), status, statusText: `${type} · ${f.AnnouncementStatus} on DOE eXCHANGE${teams.length ? ` · Teaming Partner List open` : ""}.`,
    deadlineText: due ? `Full applications due ${new Date(due).toLocaleString("en-US", { dateStyle: "long", timeStyle: "short", timeZone: "America/New_York" })} ET` : null,
    differences, documents: docs, noticeText: text.length > 500 ? condenseNotice(text) : null };
}

/** Check one listing automatically (NSF, NIH, or DOE eXCHANGE). Returns null when no automatic checker applies. */
export async function autoCheck(o: Opportunity): Promise<(AgencyCheck & { noticeText?: string | null }) | null> {
  const kind = autoCheckerFor(o);
  if (!kind) return null;
  try { return kind === "nsf" ? await checkNsf(o) : kind === "nih" ? await checkNih(o) : fromExchange(o, await loadExchange()); }
  catch (err) {
    const site = agencySite(o)!, where = kind === "doe-exchange" ? "exchange.energy.gov" : site.domains[0];
    return { ...base(where, site.name, kind === "nsf" ? "NSF solicitation page" : kind === "nih" ? "NIH Guide search" : "DOE eXCHANGE announcement list"), status: "unreachable", statusText: `Could not reach ${where}: ${(err as Error).message}`.slice(0, 300) };
  }
}

/**
 * Apply a check to a listing: store it, add the agency's notice documents, use the agency's notice text when
 * the listing had none, and record a change when the agency's status differs from the listing.
 */
export function applyAgencyCheck(o: Opportunity, check: AgencyCheck & { noticeText?: string | null }): { changed: boolean } {
  const { noticeText, ...c } = check;
  const prev = o.agencyCheck;
  o.agencyCheck = c;
  const known = new Set((o.documents ?? []).map((d) => d.url));
  const add = (c.documents ?? []).filter((d) => !known.has(d.url));
  if (add.length) o.documents = [...(o.documents ?? []), ...add].slice(0, 20) as NoticeDoc[];
  if (noticeText && !o.noticeText) o.noticeText = noticeText;
  const changed = Boolean(prev && prev.status !== c.status && c.status !== "unreachable" && prev.status !== "unreachable");
  if ((changed || (!prev && c.differences?.length)) && c.status !== "unreachable") {
    const what = `${c.site}: ${c.statusText}${c.differences?.length ? ` ${c.differences.join(" ")}` : ""}`.slice(0, 400);
    o.changes = [{ at: c.checkedAt, what }, ...(o.changes ?? [])].slice(0, 10);
  }
  return { changed };
}

/** When a listing is due for an agency check: never checked, the listing changed since, or the last check is old. */
export function agencyCheckDue(o: Opportunity, days: number, now = Date.now()): boolean {
  const c = o.agencyCheck;
  if (!c) return true;
  if (c.status === "unreachable" || (c.by === "scan" && c.status === "unknown")) return now - Date.parse(c.checkedAt) > 20 * 3600_000;
  if (o.sourceRevision && c.sourceRevision && o.sourceRevision !== c.sourceRevision) return true;
  return now - Date.parse(c.checkedAt) > days * 86400_000;
}
