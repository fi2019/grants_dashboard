/**
 * Merge evaluations written by Claude (see scripts/evaluation-queue.mts) into
 * the opportunity store, validating each one first.
 *   npm run apply-evals -- evaluations.json
 */
import { promises as fs } from "node:fs";
import { z } from "zod";
import { tierFor } from "../src/lib/evaluation/claude.ts";
import { getOpportunity, updateDecision, upsertOpportunities } from "../src/lib/store/index.ts";

const Item = z.object({
  id: z.string(),
  score: z.number().int().min(1).max(10),
  whyItFits: z.string().min(20),
  proposedProject: z.string(),
  targetClients: z.string(),
  recommendedPartners: z.array(z.string()),
  whyForgeQualifies: z.string(),
  risks: z.array(z.string()),
  forgeRole: z.enum(["lead", "partner", "either"]),
  roleRationale: z.string(),
  /** Facts read from the notice, filled in only where the listing left them blank. */
  facts: z.object({
    closeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    awardFloor: z.number().positive().nullable().optional(),
    awardCeiling: z.number().positive().nullable().optional(),
    estimatedFunding: z.number().positive().nullable().optional(),
    expectedAwards: z.number().positive().nullable().optional(),
    costSharing: z.boolean().nullable().optional(),
    eligibility: z.string().max(3000).nullable().optional(),
    submission: z.string().max(1500).nullable().optional(),
  }).optional(),
});

const file = process.argv[2];
if (!file) throw new Error("Usage: npm run apply-evals -- evaluations.json");
const raw = JSON.parse(await fs.readFile(file, "utf8"));
const now = new Date().toISOString();
const updates = [];
const problems: string[] = [];
for (const [i, entry] of (Array.isArray(raw) ? raw : []).entries()) {
  const parsed = Item.safeParse(entry);
  if (!parsed.success) { problems.push(`#${i} (${entry?.id ?? "no id"}): ${parsed.error.issues.map((x) => `${x.path.join(".")} ${x.message}`).join("; ")}`); continue; }
  const o = await getOpportunity(parsed.data.id);
  if (!o) { problems.push(`#${i}: no opportunity ${parsed.data.id}`); continue; }
  const { id: _id, facts, ...ev } = parsed.data;
  o.evaluation = { ...ev, tier: tierFor(ev.score), model: "Claude (scheduled daily scan)", evaluatedAt: now };
  o.reevaluate = null;
  if (facts) {
    const filled: Record<string, unknown> = {};
    if (facts.closeDate && !o.closeDate) { o.closeDate = new Date(`${facts.closeDate}T23:59:00Z`).toISOString(); filled.closeDate = facts.closeDate; }
    for (const k of ["awardFloor", "awardCeiling", "estimatedFunding", "expectedAwards"] as const) if (facts[k] && o[k] == null) { o[k] = facts[k]!; filled[k] = facts[k]; }
    if (typeof facts.costSharing === "boolean" && o.costSharing == null) { o.costSharing = facts.costSharing; filled.costSharing = facts.costSharing; }
    if (facts.eligibility && !o.eligibilityText) { o.eligibilityText = facts.eligibility; filled.eligibility = true; }
    if (facts.submission) filled.submission = facts.submission;
    o.noticeFacts = Object.keys(filled).length ? { ...filled, at: now } : o.noticeFacts ?? null;
  }
  updates.push(o);
}
await upsertOpportunities(updates);
// Strong fits move from New to Screening (upsert keeps the stored stage, so set it separately).
for (const o of updates) if (o.evaluation!.score >= 6 && o.stage === "new") await updateDecision(o.id, { stage: "screening" });
console.log(`Applied ${updates.length} evaluations.${problems.length ? ` Skipped ${problems.length}:\n- ${problems.join("\n- ")}` : ""}`);
if (problems.length && !updates.length) process.exit(1);
