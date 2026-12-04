/**
 * EnergyWerx (https://www.energywerx.org/opportunities), the DEFENSEWERX hub that runs DOE
 * partnership-intermediary opportunities (vouchers, technical-assistance hubs, prize-style calls) for
 * DOE offices (OE, CMEI, OTC and others). Public pages, no key. Applications go through EnergyWerx's
 * own portal, which needs an account (see the sources list).
 *
 * The opportunities page lists Current, Upcoming and Past cards; Current and Upcoming are kept and each
 * one's page is read for its description and downloadable files (program rules are the notice).
 */
import type { Opportunity } from "../types";
import type { FetchOptions, SourceResult } from "./types";
import { htmlToText } from "./doe-exchange";
import { condenseNotice } from "./documents";

const BASE = "https://www.energywerx.org";
export const EW_LIST = `${BASE}/opportunities`;
const UA = "ForgeGrantsScanner/1.0";
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export interface EwCard { section: "current" | "upcoming" | "past"; title: string; url: string; deadline: string | null; deadlineText: string }

/** "09" "February" "3:00 pm" "ET" "2027" -> ISO (Eastern). */
export function ewDeadline(day: string, month: string, time: string, year: string): string | null {
  const m = MONTHS.indexOf(month.trim().toLowerCase()), d = Number(day), y = Number(year);
  if (m < 0 || !d || !y) return null;
  const t = time.trim().match(/^(\d{1,2}):(\d{2})\s*(am|pm)$/i);
  let h = t ? Number(t[1]) % 12 : 17; const min = t ? Number(t[2]) : 0;
  if (t?.[3].toLowerCase() === "pm") h += 12;
  const offset = m >= 2 && m <= 10 ? "-04:00" : "-05:00";
  const iso = new Date(`${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}:00${offset}`);
  return Number.isNaN(iso.getTime()) ? null : iso.toISOString();
}

const divText = (html: string, cls: string) => [...html.matchAll(new RegExp(`<div class="${cls}">([^<]*)</div>`, "g"))].map((m) => m[1].trim());

export function parseEwList(html: string): EwCard[] {
  const out: EwCard[] = [];
  // Sections start at their <h2> ("Current Opportunities", "Upcoming Opportunities", "Past Opportunities").
  const parts = html.split(/<h2\b/);
  for (const part of parts.slice(1)) {
    const head = htmlToText(part.slice(part.indexOf(">") + 1, part.indexOf("</h2>"))).toLowerCase();
    const section = head.startsWith("current") ? "current" : head.startsWith("upcoming") ? "upcoming" : head.startsWith("past") ? "past" : null;
    if (!section) continue;
    for (const item of part.split(/role="listitem"/).slice(1)) {
      const title = htmlToText(item.match(/<h3[^>]*>([\s\S]*?)<\/h3>/)?.[1] ?? "");
      const href = item.match(/href="(\/(?:doe-opportunities|opportunities)\/[^"]+)"/)?.[1];
      if (!title || !href) continue;
      const day = divText(item, "home-event-featured-date")[0] ?? "";
      const month = item.match(/home-event-featured-date">[^<]*<\/div><div>([^<]+)<\/div>/)?.[1] ?? "";
      const time = divText(item, "deadline-time")[0] ?? "";
      const year = divText(item, "home-event-featured-year-label")[0] ?? "";
      const heading = divText(item, "deadline-heading")[0] ?? "";
      out.push({ section, title, url: BASE + href, deadline: ewDeadline(day, month, time, year), deadlineText: [heading, day, month, year, time].filter(Boolean).join(" ") });
    }
  }
  return out;
}

export interface EwDetail { text: string; files: { name: string; url: string }[] }
export function parseEwDetail(html: string): EwDetail {
  const rich = [...html.matchAll(/<div class="event-rich w-richtext">([\s\S]*?)<\/div>/g)].map((m) => htmlToText(m[1])).filter(Boolean);
  const files = [...html.matchAll(/<a[^>]+href="(https:\/\/cdn\.prod\.website-files\.com\/[^"]+\.(?:pdf|docx?|xlsx?))"[^>]*>([\s\S]*?)<\/a>/gi)]
    .map((m) => ({ url: m[1], name: htmlToText(m[2]) || decodeURIComponent(m[1].split("/").pop() ?? "").replace(/^[0-9a-f]+_/, "") }));
  return { text: rich.join("\n\n"), files: [...new Map(files.map((f) => [f.url, f])).values()] };
}

const slug = (url: string) => url.split("/").filter(Boolean).pop() ?? url;

export function ewOpportunity(c: EwCard, d: EwDetail | null, now: string): Opportunity {
  const rules = d?.files.find((f) => /program rules|rules|solicitation|notice/i.test(f.name)) ?? null;
  return {
    id: `energywerx:${slug(c.url)}`,
    source: "energywerx",
    sourceUrl: c.url,
    number: null,
    title: c.title,
    agency: "Department of Energy – via EnergyWerx (DEFENSEWERX)",
    agencyCode: "DOE",
    description: [`EnergyWerx ${c.section === "upcoming" ? "upcoming" : "current"} opportunity. ${c.deadline ? `Deadline ${new Date(c.deadline).toLocaleString("en-US", { dateStyle: "long", timeStyle: "short", timeZone: "America/New_York" })} ET.` : c.deadlineText ? `${c.deadlineText}.` : ""}`,
      d?.text ?? "", d?.files.length ? `Downloadable files: ${d.files.map((f) => f.name).join("; ")}` : ""].filter(Boolean).join("\n\n").slice(0, 20000),
    eligibilityText: null,
    fundingInstruments: ["O"],
    costSharing: null,
    awardFloor: null, awardCeiling: null, estimatedFunding: null, expectedAwards: null,
    postedDate: null,
    closeDate: c.deadline,
    status: c.section === "upcoming" ? "forecasted" : "posted",
    fetchedAt: now,
    sourceRevision: d ? String(d.text.length) + ":" + (c.deadline ?? "") : null,
    noticeHints: { attachments: (rules ? [rules] : []).concat((d?.files ?? []).filter((f) => f !== rules)).map((f) => ({ name: f.name, url: f.url })), links: [] },
    // The opportunity page itself is the call (description, dates, process, eligibility, review); its files are rules and templates.
    ...(d && d.text.length > 500 ? {
      noticeText: condenseNotice(d.text), noticeCheckedAt: now,
      documents: [{ name: `${c.title} (EnergyWerx page)`.slice(0, 200), url: c.url, kind: "html" as const, role: "notice" as const, from: "link" as const, pages: null, chars: d.text.length, fetchedAt: now },
        ...d.files.map((f) => ({ name: f.name.slice(0, 200), url: f.url, kind: /\.pdf$/i.test(f.url) ? "pdf" as const : /\.docx?$/i.test(f.url) ? "docx" as const : "other" as const,
          role: /template|form|budget|narrative/i.test(f.name) ? "template" as const : /rules|solicitation|notice|call/i.test(f.name) ? "notice" as const : "other" as const, from: "attachment" as const, pages: null, chars: 0, fetchedAt: now }))],
    } : {}),
    screening: null, evaluation: null, stage: "new", internalReviewDate: null, owner: null, notes: "", updatedAt: now,
  };
}

async function get(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" }, cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

export async function fetchEnergyWerx(_opts?: FetchOptions): Promise<SourceResult> {
  const errors: string[] = [];
  try {
    const cards = parseEwList(await get(EW_LIST)).filter((c) => c.section !== "past");
    const now = new Date().toISOString();
    const ops: Opportunity[] = [];
    for (const c of cards) {
      let d: EwDetail | null = null;
      try { d = parseEwDetail(await get(c.url)); } catch (e) { errors.push(`EnergyWerx ${slug(c.url)}: ${(e as Error).message}`); }
      ops.push(ewOpportunity(c, d, now));
    }
    if (!cards.length) errors.push("EnergyWerx: no current opportunities found (the page layout may have changed)");
    return { source: "energywerx", opportunities: ops, errors };
  } catch (e) {
    return { source: "energywerx", opportunities: [], errors: [`EnergyWerx: ${(e as Error).message}`] };
  }
}
