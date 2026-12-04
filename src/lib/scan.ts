import { evaluateWithClaude, isClaudeConfigured } from "./evaluation/claude";
import { profile } from "./profile";
import { screen } from "./screening/criteria";
import { classifyMechanisms } from "./screening/mechanism";
import { findDuplicate, type DupMatch, type DupRecord } from "./dedupe";
import { gatherNoticeDocs, urlsInText } from "./sources/documents";
import { fetchDetails } from "./sources/grants-gov";
import { fetchPastAwards } from "./sources/past-awards";
import { CONNECTORS, connectorFor } from "./sources";
import { listOpportunities, saveScanLog, upsertOpportunities, type ScanLog } from "./store";
import type { AlsoListed, NoticeHints, Opportunity } from "./types";

export interface ScanOptions {
  /** Cap on Claude calls per scan, to control cost. */
  maxEvaluations?: number;
  /** Only send opportunities at or above this pre-score to Claude. */
  minPreScore?: number;
  /** Extra search keywords (the team's keywords from the hosted page). */
  extraKeywords?: string[];
  /** Opportunities the team added by hand or imported (hosted page "manual" records), for duplicate checks. */
  manualRecords?: DupRecord[];
  /** Most new listings to look up notice documents for in one run. */
  maxNoticeLookups?: number;
  /** Most stored open listings to refresh from their source in one run. */
  maxRefresh?: number;
  /** Most older listings without notice documents to look up in one run. */
  maxBackfill?: number;
  /** Swap the document fetcher (tests). */
  gather?: typeof gatherNoticeDocs;
  log?: (msg: string) => void;
}

/** A scanned listing that matches an opportunity the team added by hand: the session writes it onto that record. */
export interface ManualMatch {
  manualId: string;
  reason: string;
  listing: Pick<Opportunity, "id" | "source" | "sourceUrl" | "number" | "title" | "agency" | "closeDate" | "awardFloor" | "awardCeiling" | "documents"> & { noticeExcerpt: string | null };
}

const DAY = 86_400_000;
const LISTS_ONLY_OPEN = new Set<string>(["doe-exchange", "doe-sc", "energywerx"]);
const isStillOpen = (o: Opportunity, now: number) => (o.status === "posted" || o.status === "forecasted" || o.status === "unknown") && (!o.closeDate || Date.parse(o.closeDate) >= now - DAY);

function dupRecordOf(o: Opportunity): DupRecord {
  return { id: o.id, kind: "store", number: o.number, title: o.title, agency: o.agency, closeDate: o.closeDate,
    urls: [o.sourceUrl, ...(o.documents ?? []).filter((d) => d.role === "notice").map((d) => d.url), ...(o.alsoListedAt ?? []).map((a) => a.url)] };
}

/** Hints for finding the notice when the source gave none: links in the description and a non-generic listing page. */
function fallbackHints(o: Opportunity): NoticeHints {
  const links = urlsInText(`${o.description ?? ""}\n${o.eligibilityText ?? ""}`);
  // A listing page of its own (not Grants.gov, read through its API, nor the DHS forecast, which is one shared page for every item).
  if (o.sourceUrl && !["grants.gov", "dhs-apfs", "doe-exchange"].includes(o.source)) links.push(o.sourceUrl);
  return { attachments: [], links: [...new Set(links)] };
}

function mergeHints(a: NoticeHints | null | undefined, b: NoticeHints): NoticeHints {
  return { attachments: [...(a?.attachments ?? [])], links: [...new Set([...(a?.links ?? []), ...b.links])] };
}

const addChange = (o: Opportunity, what: string, at: string) => { o.changes = [{ at, what }, ...(o.changes ?? [])].slice(0, 10); };

/**
 * Pipeline: fetch from every connector → details for listings we don't have → link duplicates
 * (same notice number, notice document or title) instead of adding them → read the notice
 * documents (attachments, linked pages, PDFs) → screen → refresh stored open listings (deadline,
 * amounts, eligibility, status, notice) → re-screen everything → save.
 */
export async function runScan(opts: ScanOptions = {}): Promise<ScanLog> {
  const log = opts.log ?? (() => {});
  const gather = opts.gather ?? gatherNoticeDocs;
  const maxEvaluations = opts.maxEvaluations ?? Number(process.env.MAX_EVALUATIONS_PER_SCAN ?? 15);
  const minPreScore = opts.minPreScore ?? Number(process.env.MIN_PRESCORE_FOR_EVALUATION ?? 40);
  const maxNoticeLookups = opts.maxNoticeLookups ?? 40;
  const maxRefresh = opts.maxRefresh ?? 400;
  const maxBackfill = opts.maxBackfill ?? 15;
  const startedAt = new Date().toISOString();
  const nowMs = Date.parse(startedAt);
  const errors: string[] = [];
  const bySource: Record<string, number> = {};

  const fetchOpts = {
    keywords: [...new Set([...profile.searchKeywords, ...(opts.extraKeywords ?? [])].map((k) => k.trim()).filter(Boolean))],
    agencyPrefixes: profile.federalAgencies.flatMap((a) => a.grantsGovPrefixes),
    maxPerAgencySweep: 250,
  };

  const fetched: Opportunity[] = [];
  for (const c of CONNECTORS) {
    log(`Fetching ${c.label}…`);
    const r = await c.fetch(fetchOpts);
    bySource[c.id] = r.opportunities.length;
    errors.push(...r.errors);
    fetched.push(...r.opportunities);
  }

  const stored = await listOpportunities();
  const byId = new Map(stored.map((o) => [o.id, o]));
  const touched = new Map<string, Opportunity>();   // stored listings changed this run
  const fresh = fetched.filter((o) => !byId.has(o.id));
  log(`${fetched.length} fetched, ${fresh.length} not seen before`);

  for (const o of fresh) {
    const connector = connectorFor(o.source);
    if (connector?.details) {
      try {
        Object.assign(o, await connector.details(o.id.split(":")[1]));
      } catch (e) {
        errors.push(`details ${o.id}: ${(e as Error).message}`);
      }
    }
    o.screening = screen(o);
    o.mechanisms = classifyMechanisms(o);
  }

  // ---- Duplicates: link to the existing record instead of adding a second entry ----
  const manualPool: DupRecord[] = (opts.manualRecords ?? []).map((m) => ({ ...m, kind: "manual" as const }));
  const pool: DupRecord[] = [...stored.map(dupRecordOf), ...manualPool];
  const manualMatches: ManualMatch[] = [];
  let duplicatesLinked = 0;
  const linkDuplicate = (o: Opportunity, m: DupMatch) => {
    duplicatesLinked++;
    const also: AlsoListed = { source: o.source, id: o.id, url: o.sourceUrl, number: o.number, title: o.title, agency: o.agency, reason: m.reason, seenAt: startedAt };
    if (m.kind === "manual") {
      manualMatches.push({ manualId: m.id, reason: m.reason, listing: { id: o.id, source: o.source, sourceUrl: o.sourceUrl, number: o.number, title: o.title, agency: o.agency, closeDate: o.closeDate,
        awardFloor: o.awardFloor, awardCeiling: o.awardCeiling, documents: o.documents ?? [], noticeExcerpt: o.noticeText?.slice(0, 20000) ?? null } });
      log(`Duplicate of a team record (${m.id}): ${o.title} (${m.reason})`);
      return;
    }
    const target = touched.get(m.id) ?? byId.get(m.id) ?? accepted.find((x) => x.id === m.id);
    if (!target) return;
    target.alsoListedAt = [...(target.alsoListedAt ?? []).filter((a) => a.id !== o.id), also].slice(-10);
    // Fill blanks on the kept record from the duplicate.
    for (const k of ["description", "eligibilityText", "closeDate", "awardFloor", "awardCeiling", "estimatedFunding", "expectedAwards", "number"] as const) {
      if ((target[k] === null || target[k] === undefined || target[k] === "") && o[k] !== null && o[k] !== undefined) (target as unknown as Record<string, unknown>)[k] = o[k];
    }
    if (o.noticeHints) target.noticeHints = { attachments: [...(target.noticeHints?.attachments ?? []), ...o.noticeHints.attachments], links: [...new Set([...(target.noticeHints?.links ?? []), ...o.noticeHints.links])] };
    if (!target.noticeText && o.noticeText) { target.noticeText = o.noticeText; target.documents = o.documents; target.noticeCheckedAt = startedAt; }
    if (byId.has(target.id)) touched.set(target.id, target);
    log(`Duplicate linked to ${target.id}: ${o.title} (${m.reason})`);
  };
  const accepted: Opportunity[] = [];
  for (const o of fresh) {
    const m = findDuplicate({ ...dupRecordOf(o), kind: "store" }, [...pool, ...accepted.map(dupRecordOf)]);
    if (m) linkDuplicate(o, m); else accepted.push(o);
  }

  // ---- Notice documents for new listings (most promising first) ----
  let noticesRead = 0;
  const lookup = async (o: Opportunity) => {
    const hints = mergeHints(o.noticeHints, fallbackHints(o));
    if (!hints.attachments.length && !hints.links.length) { o.noticeCheckedAt = startedAt; return; }
    const r = await gather(hints, { number: o.number, title: o.title });
    o.documents = r.documents;
    if (r.noticeText) { o.noticeText = r.noticeText; noticesRead++; }
    o.noticeCheckedAt = startedAt;
    errors.push(...r.errors.slice(0, 3).map((e) => `notice ${o.id}: ${e}`));
  };
  const toRead = [...accepted].filter((o) => !(o.noticeText && o.noticeCheckedAt)).sort((a, b) => (b.screening?.preScore ?? 0) - (a.screening?.preScore ?? 0)).slice(0, maxNoticeLookups);
  for (const o of toRead) {
    log(`Reading the notice for: ${o.title}`);
    try { await lookup(o); } catch (e) { errors.push(`notice ${o.id}: ${(e as Error).message}`); }
  }
  // A notice document can reveal a duplicate the listing alone didn't (same PDF linked from two places).
  for (const o of [...toRead]) {
    const others = accepted.filter((x) => x !== o);
    const m = findDuplicate({ ...dupRecordOf(o), kind: "store" }, [...pool, ...others.map(dupRecordOf)]);
    if (m && m.reason === "same notice document or page") { accepted.splice(accepted.indexOf(o), 1); linkDuplicate(o, m); }
  }
  for (const o of accepted) {
    o.screening = screen(o);
    o.mechanisms = classifyMechanisms(o);
  }

  // Past awards under the same program, cached per program so shared listings are fetched once.
  const awardCache = new Map<string, Promise<Opportunity["pastAwards"]>>();
  for (const o of accepted) {
    const key = (o.agencyCode ?? "").startsWith("NSF") ? `nsf:${o.title}` : `al:${(o.assistanceListings ?? []).join(",")}`;
    if (!awardCache.has(key)) awardCache.set(key, fetchPastAwards(o).catch((e) => { errors.push(`past awards ${o.id}: ${(e as Error).message}`); return null; }));
    o.pastAwards = await awardCache.get(key)!;
  }

  // ---- Keep stored listings current ----
  const seenNow = new Map(fetched.map((o) => [o.id, o]));
  let refreshed = 0, changed = 0, closed = 0;
  const openStored = stored.filter((o) => isStillOpen(o, nowMs));
  for (const o of stored) {
    // Status from today's search results; past-deadline listings that dropped out are closed.
    const hit = seenNow.get(o.id);
    if (hit && hit.status !== o.status && hit.status !== "unknown") { addChange(o, `Status changed from ${o.status} to ${hit.status}`, startedAt); if (o.evaluation) o.reevaluate = `status changed to ${hit.status}`; o.status = hit.status; touched.set(o.id, o); changed++; }
    if (!hit && o.closeDate && Date.parse(o.closeDate) < nowMs - DAY && o.status !== "closed") { o.status = "closed"; touched.set(o.id, o); closed++; }
    // Sources that list only what is open (DOE eXCHANGE, Office of Science): gone from today's list = no longer open.
    if (!hit && LISTS_ONLY_OPEN.has(o.source) && (bySource[o.source] ?? 0) > 0 && o.status !== "closed") {
      addChange(o, `No longer listed as open on ${connectorFor(o.source)?.label ?? o.source}`, startedAt); o.status = "closed"; touched.set(o.id, o); closed++;
    }
    // Their listings carry no revision API, so compare today's copy with the stored one.
    if (hit && hit !== o && LISTS_ONLY_OPEN.has(o.source) && (hit.sourceRevision ?? "") !== (o.sourceRevision ?? "")) {
      const what: string[] = [];
      if ((hit.closeDate ?? "").slice(0, 16) !== (o.closeDate ?? "").slice(0, 16)) what.push(`Deadline: ${o.closeDate?.slice(0, 10) ?? "blank"} → ${hit.closeDate?.slice(0, 10) ?? "blank"}`);
      if ((hit.description ?? "") !== (o.description ?? "")) what.push("Description changed");
      Object.assign(o, { title: hit.title, description: hit.description, closeDate: hit.closeDate, sourceUrl: hit.sourceUrl, sourceRevision: hit.sourceRevision, fetchedAt: startedAt });
      if (hit.noticeText) { o.noticeText = hit.noticeText; o.documents = hit.documents; o.noticeCheckedAt = startedAt; }
      if (what.length) { addChange(o, what.join("; "), startedAt); changed++; if (o.evaluation) o.reevaluate = what.join("; ").slice(0, 300); }
      touched.set(o.id, o);
    }
  }
  for (const o of openStored.filter((x) => x.source === "grants.gov").slice(0, maxRefresh)) {
    try {
      const d = await fetchDetails(o.id.split(":")[1]);
      refreshed++;
      if (d.sourceRevision && d.sourceRevision === o.sourceRevision) { o.noticeHints = d.noticeHints ?? o.noticeHints; continue; }
      // The first refresh of a listing only records its revision; changes are reported from then on.
      const firstTime = !o.sourceRevision;
      const what: string[] = [];
      const fmt = (v: unknown) => v === null || v === undefined || v === "" ? "blank" : typeof v === "number" ? `$${v.toLocaleString("en-US")}` : String(v).slice(0, 10);
      for (const [k, label] of [["closeDate", "Deadline"], ["awardFloor", "Award floor"], ["awardCeiling", "Award ceiling"], ["estimatedFunding", "Total funding"], ["costSharing", "Cost sharing"]] as const) {
        const nv = (d as Record<string, unknown>)[k];
        if (nv !== undefined && String(nv ?? "").slice(0, 10) !== String(o[k] ?? "").slice(0, 10)) what.push(`${label}: ${fmt(o[k])} → ${fmt(nv)}`);
      }
      if (d.eligibilityText !== undefined && (d.eligibilityText ?? "") !== (o.eligibilityText ?? "")) what.push("Eligibility text changed");
      if (d.description !== undefined && (d.description ?? "") !== (o.description ?? "")) what.push("Description changed");
      const oldAtt = new Set((o.noticeHints?.attachments ?? []).map((a) => a.url)), newAtt = (d.noticeHints?.attachments ?? []).filter((a) => !oldAtt.has(a.url));
      if (o.noticeHints && newAtt.length) what.push(`New attachment${newAtt.length > 1 ? "s" : ""}: ${newAtt.map((a) => a.name).slice(0, 3).join(", ")}`);
      Object.assign(o, d, { fetchedAt: startedAt });
      if (newAtt.length && o.noticeHints) o.noticeCheckedAt = null;   // look at the notice again below
      if (what.length && !firstTime) {
        changed++;
        addChange(o, what.join("; "), startedAt);
        if (o.evaluation && what.some((w) => /Deadline|Award|Cost|Eligibility|attachment/.test(w))) o.reevaluate = what.join("; ").slice(0, 300);
      }
      touched.set(o.id, o);
    } catch (e) {
      errors.push(`refresh ${o.id}: ${(e as Error).message}`);
    }
  }

  // Notice documents for older open listings that never had them (best fits first), or whose attachments changed.
  const backfill = openStored
    .filter((o) => !o.noticeCheckedAt)
    .sort((a, b) => (b.evaluation?.score ?? (b.screening?.preScore ?? 0) / 10) - (a.evaluation?.score ?? (a.screening?.preScore ?? 0) / 10))
    .slice(0, maxBackfill);
  for (const o of backfill) {
    log(`Reading the notice for stored listing: ${o.title}`);
    const had = Boolean(o.noticeText);
    try { await lookup(o); } catch (e) { errors.push(`notice ${o.id}: ${(e as Error).message}`); }
    if (o.noticeText && !had && o.evaluation) o.reevaluate = o.reevaluate ?? "notice document found";
    touched.set(o.id, o);
  }

  // Re-screen everything stored, so roles, checks, blockers and types follow the latest rules and notice text.
  for (const o of stored) {
    const before = JSON.stringify([o.screening?.preScore, o.screening?.leadRole, o.screening?.blockers, o.mechanisms]);
    o.screening = screen(o);
    o.mechanisms = classifyMechanisms(o);
    if (JSON.stringify([o.screening.preScore, o.screening.leadRole, o.screening.blockers, o.mechanisms]) !== before) touched.set(o.id, o);
  }

  let evaluated = 0;
  if (isClaudeConfigured()) {
    const candidates = accepted
      .filter((o) => o.screening && o.screening.blockers.length === 0 && o.screening.preScore >= minPreScore)
      .sort((a, b) => b.screening!.preScore - a.screening!.preScore)
      .slice(0, maxEvaluations);
    for (const o of candidates) {
      log(`Evaluating: ${o.title}`);
      try {
        o.evaluation = await evaluateWithClaude(o);
        evaluated++;
      } catch (e) {
        errors.push(`evaluate ${o.id}: ${(e as Error).message}`);
      }
    }
  } else if (maxEvaluations > 0) {
    // With --max-evaluations 0 the scheduled Claude session scores listings itself, so this isn't a problem.
    errors.push("ANTHROPIC_API_KEY not set: skipped Claude evaluation; pre-scores only.");
  }

  // Blockers are shown on the opportunity but never auto-decline it: a rule
  // often applies to only one track of a multi-track program.
  for (const o of accepted) {
    if (o.evaluation && o.evaluation.score >= 6) o.stage = "screening";
  }

  const { added } = await upsertOpportunities(accepted);
  if (touched.size) await upsertOpportunities([...touched.values()]);
  const result: ScanLog = {
    startedAt,
    finishedAt: new Date().toISOString(),
    fetched: fetched.length,
    added,
    evaluated,
    bySource,
    errors,
    duplicatesLinked,
    noticesRead,
    refreshed,
    changed,
    closed,
    reevaluate: (await listOpportunities()).filter((o) => o.reevaluate).length,
    manualMatches,
  };
  await saveScanLog(result);
  return result;
}

/** Re-run Claude on one opportunity (from the detail page). */
export async function reevaluate(o: Opportunity): Promise<Opportunity> {
  o.screening = screen(o);
  o.evaluation = await evaluateWithClaude(o);
  await upsertOpportunities([o]);
  return o;
}
