/**
 * Claude scoring without an API key. The scheduled daily-scan session (which is
 * Claude) evaluates new opportunities itself:
 *
 *   npm run eval-queue -- out.json [max]      write the opportunities to evaluate
 *   (Claude writes evaluations.json: [{ id, score, whyItFits, ... }])
 *   npm run apply-evals -- evaluations.json   validate and merge them
 *
 * Picks open opportunities that changed since Claude scored them (reevaluate is set) first,
 * then unevaluated ones with no hard blockers and a pre-score of 40+, highest first.
 * Each item carries the notice text read from the NOFO or solicitation, when the scan found it.
 */
import { promises as fs } from "node:fs";
import { isOpen } from "../src/lib/dashboard.ts";
import { listOpportunities } from "../src/lib/store/index.ts";

const out = process.argv[2] ?? "eval-queue.json";
const max = Number(process.argv[3] ?? 15);
const all = await listOpportunities();
const changed = all.filter((o) => o.reevaluate && isOpen(o)).sort((a, b) => (b.evaluation?.score ?? 0) - (a.evaluation?.score ?? 0));
const fresh = all
  .filter((o) => !o.evaluation && isOpen(o) && o.screening && !o.screening.blockers.length && o.screening.preScore >= 40)
  .sort((a, b) => b.screening!.preScore - a.screening!.preScore);
const queue = [...changed, ...fresh]
  .slice(0, max)
  .map((o) => ({
    id: o.id, title: o.title, agency: o.agency, number: o.number, deadline: o.closeDate, types: o.mechanisms,
    award: { floor: o.awardFloor, ceiling: o.awardCeiling, total: o.estimatedFunding, count: o.expectedAwards },
    costSharing: o.costSharing, eligibility: o.eligibilityText?.slice(0, 3000), description: o.description?.slice(0, 6000),
    automatedChecks: o.screening?.criteria.map((c) => `${c.label}: ${c.status} (${c.evidence})`), leadRole: o.screening?.leadRole,
    noticeDocuments: (o.documents ?? []).map((d) => `${d.role}: ${d.name}${d.pages ? ` (${d.pages} pages)` : ""}${d.error ? ` [could not read: ${d.error}]` : ""}`),
    notice: o.noticeText ? o.noticeText.slice(0, 40000) : null,
    ...(o.reevaluate ? { rescoreBecause: o.reevaluate, previousScore: o.evaluation?.score ?? null, changes: (o.changes ?? []).slice(0, 3) } : {}),
  }));
await fs.writeFile(out, JSON.stringify(queue, null, 1));
console.log(`${queue.length} opportunities to evaluate -> ${out}`);
