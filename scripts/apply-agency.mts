/**
 * Store what the scan session (Claude) found on each posting agency's own site (docs/daily-scan.md step 2c).
 *
 *   npm run apply-agency -- findings.json
 *
 * findings.json: [{ id, status, url, statusText, method, deadlineText?, differences?, latestVersion?,
 *   documents?: [{ name, url, role }], noticeUrl? }]
 * When `noticeUrl` is given and the listing has no notice text yet, the notice is downloaded and read here.
 * Only official sources are accepted (.gov, .mil, and the agency domains in sources/agency.ts).
 */
import { promises as fs } from "node:fs";
import { z } from "zod";
import { agencySite, applyAgencyCheck } from "../src/lib/sources/agency.ts";
import { condenseNotice, fetchDocument } from "../src/lib/sources/documents.ts";
import { getOpportunity, upsertOpportunities } from "../src/lib/store/index.ts";
import type { AgencyCheck, NoticeDoc, Opportunity } from "../src/lib/types.ts";

const Url = z.string().url().max(1000);
const Item = z.object({
  id: z.string(),
  status: z.enum(["active", "archived", "closed", "forecast", "not_found", "unreachable", "unknown"]),
  url: Url.nullable(),
  statusText: z.string().min(5).max(600),
  method: z.string().max(200).default("web search of the agency's site"),
  deadlineText: z.string().max(400).nullable().optional(),
  differences: z.array(z.string().max(400)).max(8).optional(),
  latestVersion: z.object({ number: z.string().max(80), url: Url.nullable() }).nullable().optional(),
  documents: z.array(z.object({ name: z.string().max(200), url: Url, role: z.enum(["notice", "template", "form", "other"]) })).max(15).optional(),
  noticeUrl: Url.nullable().optional(),
});

const official = (o: Opportunity, url: string) => {
  try {
    const h = new URL(url).hostname.toLowerCase();
    if (/\.(gov|mil)$/.test(h)) return true;
    return (agencySite(o)?.domains ?? []).some((d) => h === d || h.endsWith("." + d));
  } catch { return false; }
};
const kindOf = (u: string): NoticeDoc["kind"] => /\.pdf(\?|#|$)/i.test(u) ? "pdf" : /\.docx?(\?|#|$)/i.test(u) ? "docx" : "html";

const file = process.argv[2];
if (!file) throw new Error("Usage: npm run apply-agency -- findings.json");
const raw = JSON.parse(await fs.readFile(file, "utf8"));
const now = new Date().toISOString();
const updates: Opportunity[] = [], problems: string[] = [];
let changed = 0, noticesRead = 0;
for (const [i, entry] of (Array.isArray(raw) ? raw : []).entries()) {
  const parsed = Item.safeParse(entry);
  if (!parsed.success) { problems.push(`#${i} (${entry?.id ?? "no id"}): ${parsed.error.issues.map((x) => `${x.path.join(".")} ${x.message}`).join("; ")}`); continue; }
  const f = parsed.data, o = await getOpportunity(f.id);
  if (!o) { problems.push(`#${i}: no opportunity ${f.id}`); continue; }
  const bad = [f.url, f.noticeUrl, f.latestVersion?.url, ...(f.documents ?? []).map((d) => d.url)].filter((u): u is string => Boolean(u) && !official(o, u!));
  if (bad.length) { problems.push(`#${i} (${f.id}): not an official source: ${bad.join(", ")}`); continue; }
  const site = agencySite(o);
  const docs: NoticeDoc[] = (f.documents ?? []).map((d) => ({ name: d.name, url: d.url, kind: kindOf(d.url), role: d.role, from: "agency", pages: null, chars: 0, fetchedAt: now }));
  let noticeText: string | null = null;
  if (f.noticeUrl && !o.noticeText) {
    try {
      const d = await fetchDocument(f.noticeUrl);
      if (d.text.trim().length > 500) {
        noticeText = condenseNotice(d.text.trim()); noticesRead++;
        const known = docs.find((x) => x.url === f.noticeUrl);
        if (known) { known.chars = d.text.length; known.pages = d.pages; known.kind = d.kind as NoticeDoc["kind"]; }
        else docs.unshift({ name: "Notice (agency site)", url: f.noticeUrl, kind: d.kind as NoticeDoc["kind"], role: "notice", from: "agency", pages: d.pages, chars: d.text.length, fetchedAt: now });
      }
    } catch (err) { problems.push(`#${i} (${f.id}): could not read the notice at ${f.noticeUrl}: ${(err as Error).message}`); }
  }
  const check: AgencyCheck & { noticeText?: string | null } = {
    checkedAt: now, by: "claude", method: f.method, site: site?.domains[0] ?? (f.url ? new URL(f.url).hostname.replace(/^www\./, "") : "agency site"),
    agencyName: site?.name ?? o.agency ?? "the agency", url: f.url, status: f.status, statusText: f.statusText,
    latestVersion: f.latestVersion ?? null, deadlineText: f.deadlineText ?? null, differences: f.differences ?? [], documents: docs,
    sourceRevision: o.sourceRevision ?? null, noticeText,
  };
  if (applyAgencyCheck(o, check).changed) changed++;
  // A notice found only now should be scored against.
  if (noticeText && o.evaluation) o.reevaluate = "The notice was found on the agency's own site.";
  updates.push(o);
}
await upsertOpportunities(updates);
console.log(JSON.stringify({ applied: updates.length, statusChanges: changed, noticesRead, skipped: problems.length }));
if (problems.length) console.log(`Skipped or partly applied:\n- ${problems.join("\n- ")}`);
if (problems.length && !updates.length) process.exit(1);
