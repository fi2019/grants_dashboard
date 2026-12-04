/**
 * Confirm listings with the agency that posted them (docs/daily-scan.md step 2c).
 *
 *   npm run agency-check -- <queue.json> [--max-auto 150] [--max-queue 15] [--days 7]
 *
 * 1. NSF and NIH listings are checked automatically on nsf.gov and the NIH Guide (status, replacement,
 *    expiration, the agency's notice page; NSF solicitation text fills in a missing notice).
 * 2. Listings from every other agency that are due for a check are written to <queue.json> for the scan
 *    session (Claude) to look up on the agency's own site; it writes its findings to a file and runs
 *    `npm run apply-agency -- <findings.json>`.
 *
 * Due = never checked, the listing changed since the last check, or the last check is older than --days
 * (default 7 for automatic checks; 14 for the queue). New listings and the best fits go first.
 */
import { promises as fs } from "node:fs";
import { fitScore, isOpen } from "../src/lib/dashboard.ts";
import { agencyCheckDue, agencySite, applyAgencyCheck, autoCheck, autoCheckerFor } from "../src/lib/sources/agency.ts";
import { listOpportunities, upsertOpportunities } from "../src/lib/store/index.ts";
import type { Opportunity } from "../src/lib/types.ts";

const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith("--") && !/^\d+$/.test(a)) ?? "agency-queue.json";
const num = (name: string, d: number) => { const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : d; };
const maxAuto = num("--max-auto", 150), maxQueue = num("--max-queue", 15), days = num("--days", 7);

// Only listings from aggregators need confirming; the DHS forecast is DHS's own system.
const all = (await listOpportunities()).filter((o) => isOpen(o) && o.source === "grants.gov");
const order = (a: Opportunity, b: Opportunity) => Number(Boolean(a.agencyCheck)) - Number(Boolean(b.agencyCheck)) || (fitScore(b) ?? 0) - (fitScore(a) ?? 0);

const auto = all.filter((o) => autoCheckerFor(o) && agencyCheckDue(o, days)).sort(order).slice(0, maxAuto);
const counts: Record<string, number> = {};
let changed = 0, docsAdded = 0, noticeFilled = 0;
const updated: Opportunity[] = [];
for (let i = 0; i < auto.length; i += 4) {
  await Promise.all(auto.slice(i, i + 4).map(async (o) => {
    const before = { docs: (o.documents ?? []).length, notice: Boolean(o.noticeText) };
    const c = await autoCheck(o);
    if (!c) return;
    c.sourceRevision = o.sourceRevision ?? null;
    if (applyAgencyCheck(o, c).changed) changed++;
    docsAdded += (o.documents ?? []).length - before.docs;
    if (!before.notice && o.noticeText) { noticeFilled++; if ((o.evaluation?.score ?? 0) >= 4) o.reevaluate = `The notice was read on ${c.site}.`; }
    counts[c.status] = (counts[c.status] ?? 0) + 1;
    updated.push(o);
  }));
  await new Promise((r) => setTimeout(r, 300));   // be polite to the agency sites
}
if (updated.length) await upsertOpportunities(updated);

const queue = all.filter((o) => !autoCheckerFor(o) && agencyCheckDue(o, 14)).sort(order).slice(0, maxQueue).map((o) => {
  const site = agencySite(o);
  return {
    id: o.id, title: o.title, number: o.number, agency: o.agency, agencyCode: o.agencyCode,
    agencySite: site ? { name: site.name, domains: site.domains } : null,
    listingUrl: o.sourceUrl, listingStatus: o.status, deadline: o.closeDate, postedDate: o.postedDate,
    award: { floor: o.awardFloor, ceiling: o.awardCeiling, total: o.estimatedFunding },
    costSharing: o.costSharing, assistanceListings: o.assistanceListings ?? [],
    hasNotice: Boolean(o.noticeText), documents: (o.documents ?? []).map((d) => ({ name: d.name, url: d.url, role: d.role })),
    lastCheck: o.agencyCheck ? { at: o.agencyCheck.checkedAt, status: o.agencyCheck.status, url: o.agencyCheck.url } : null,
  };
});
await fs.writeFile(out, JSON.stringify(queue, null, 1));
const due = all.filter((o) => !autoCheckerFor(o) && agencyCheckDue(o, 14)).length;
const after = (await listOpportunities()).filter((o) => isOpen(o) && o.source === "grants.gov");
const differs = after.filter((o) => ["archived", "closed", "not_found"].includes(o.agencyCheck?.status ?? "")).length;
const summary = { autoChecked: updated.length, agencyDiffers: differs, byStatus: counts, statusChanges: changed, documentsAdded: docsAdded, noticesFilled: noticeFilled, queued: queue.length, stillDue: Math.max(0, due - queue.length) };
console.log(JSON.stringify(summary));
console.log(`${updated.length} checked on nsf.gov / the NIH Guide; ${queue.length} queued for Claude -> ${out}`);
