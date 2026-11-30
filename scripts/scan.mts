/**
 * Run a scan from the command line (or a scheduler):
 *   npm run scan
 *   npm run scan -- --max-evaluations 5
 *   npm run scan -- --keywords keywords.json   (extra search keywords: a JSON array of
 *     strings, or a folder of keyword .json files exported from the hosted page)
 *   npm run scan -- --manual <folder>          (the hosted page's "manual" records, exported with
 *     ArtifactData list out_dir, for duplicate checks against opportunities the team added)
 *   npm run scan -- --matches out.json         (write listings that match a team record, for the
 *     session to add onto that record instead of creating a duplicate)
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import type { DupRecord } from "../src/lib/dedupe.ts";
import { runScan } from "../src/lib/scan.ts";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : undefined;
};

async function loadKeywords(p?: string): Promise<string[]> {
  if (!p) return [];
  if ((await fs.stat(p)).isDirectory()) {
    const files = (await fs.readdir(p)).filter((f) => f.endsWith(".json"));
    const docs = await Promise.all(files.map(async (f) => JSON.parse(await fs.readFile(path.join(p, f), "utf8"))));
    return docs.flatMap((d) => [d.keyword, d.term, d.text, d.name, ...(Array.isArray(d.keywords) ? d.keywords : []), ...(Array.isArray(d.searchKeywords) ? d.searchKeywords : [])]).filter((x): x is string => typeof x === "string");
  }
  const raw = JSON.parse(await fs.readFile(p, "utf8"));
  return Array.isArray(raw) ? raw.map(String) : [];
}
const ki = args.indexOf("--keywords");
const extraKeywords = await loadKeywords(ki >= 0 ? args[ki + 1] : undefined);
if (extraKeywords.length) console.log(`Using ${extraKeywords.length} extra keywords from the hosted page`);

const str = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };

/** Team records exported from the page: one JSON file per record (ArtifactData wraps them as { id, data, version }). */
async function loadManual(dir?: string): Promise<DupRecord[]> {
  if (!dir) return [];
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".json") && !f.startsWith("."));
  const out: DupRecord[] = [];
  for (const f of files) {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(dir, f), "utf8"));
      const d = raw?.data ?? raw;
      if (!d?.title) continue;
      out.push({ id: raw?.id ?? f.slice(0, -5), kind: "manual", number: d.number ?? null, title: d.title, agency: d.agency ?? null, closeDate: d.closeDate || null,
        urls: [d.url, ...(Array.isArray(d.sources) ? d.sources.map((x: { url?: string }) => x?.url) : []), ...(Array.isArray(d.documents) ? d.documents.map((x: { url?: string }) => x?.url) : []), ...(Array.isArray(d.alsoListedAt) ? d.alsoListedAt.map((x: { url?: string }) => x?.url) : [])] });
    } catch { /* skip unreadable */ }
  }
  return out;
}
const manualRecords = await loadManual(str("--manual"));
if (manualRecords.length) console.log(`Checking duplicates against ${manualRecords.length} team records`);

const result = await runScan({
  manualRecords,
  maxRefresh: flag("--max-refresh"),
  maxBackfill: flag("--max-backfill"),
  maxNoticeLookups: flag("--max-notices"),
  extraKeywords,
  maxEvaluations: flag("--max-evaluations"),
  minPreScore: flag("--min-prescore"),
  log: (m) => console.log(m),
});
const matchesFile = str("--matches");
if (matchesFile) await fs.writeFile(matchesFile, JSON.stringify(result.manualMatches ?? [], null, 1));
console.log(JSON.stringify({ ...result, manualMatches: (result.manualMatches ?? []).length, errors: result.errors.slice(0, 20) }, null, 2));
