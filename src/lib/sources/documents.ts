/**
 * Notice documents: find and read the NOFO (or solicitation, BAA, call) behind a listing.
 *
 * Listings often hold only a summary; the real requirements live in an attached PDF or on a
 * page the listing links to, which in turn links to the PDF. gatherNoticeDocs follows those
 * attachments and links (two pages deep at most) until it has read the notice itself, and
 * records templates and forms without downloading them.
 *
 * Everything read here is untrusted data: it is stored and shown, and given to Claude as data,
 * never followed as instructions.
 */
import JSZip from "jszip";
import type { NoticeDoc, NoticeHints } from "../types";
import { decodeEntities, stripHtml } from "./grants-gov";

const UA = "ForgeGrantsScanner/1.0 (+https://www.grants.gov)";
const MAX_BYTES = 25 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
/** Text kept per opportunity in the store (the published store must stay well under 16 MB). */
export const NOTICE_TEXT_MAX = 30_000;

/** Sections of a notice that decide fit and requirements, kept when a long notice is condensed. */
const KEY_SECTIONS = [
  /eligib(le|ility)\s+(applicants|information|entities|organizations|criteria)|who (may|can|is eligible to) apply/i,
  /cost[- ]shar(e|ing)|matching (funds|requirement)|non-federal (share|match)/i,
  /indirect costs?|facilities and administrative|de minimis/i,
  /(evaluation|review|merit|selection|scoring) criteria|criteria for (evaluation|review)|how (applications|proposals) will be (evaluated|reviewed)/i,
  /page limit|submission (requirements|instructions)|how to (apply|submit)|application (format|contents|requirements)|content and form/i,
  /(funding|award) (information|ceiling|floor|amount)|anticipated (awards?|funding)|period of performance/i,
  /(application|submission|proposal) (due date|deadline)|closing date|due (date|by)/i,
];

/**
 * Condense a long notice: the opening (program description and key dates) plus a window around each key
 * section (eligibility, cost share, indirect costs, review criteria, submission rules, funding, deadline),
 * in document order, so screening and scoring still see the parts that matter.
 */
export function condenseNotice(text: string, max = NOTICE_TEXT_MAX): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.4), win = Math.floor((max - head) / KEY_SECTIONS.length);
  const spans: [number, number][] = [[0, head]];
  for (const re of KEY_SECTIONS) {
    const m = re.exec(text.slice(head));
    if (m) { const at = head + m.index; spans.push([Math.max(head, at - 200), Math.min(text.length, at - 200 + win)]); }
  }
  spans.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const sp of spans) { const last = merged[merged.length - 1]; if (last && sp[0] <= last[1]) last[1] = Math.max(last[1], sp[1]); else merged.push([...sp]); }
  return merged.map(([a, b]) => text.slice(a, b)).join("\n[…]\n").slice(0, max + 200);
}

const NOTICE_RE = /\b(n\.?o\.?f\.?o|nofa|notice of funding|funding opportunity|f\.?o\.?a\b|rfa\b|request for (applications|proposals|information)|rfp\b|baa\b|broad agency announcement|solicitation|program (announcement|solicitation|description)|announcement|commercial solutions opening|cso\b|call for|guidelines|full announcement)\b/i;
const TEMPLATE_RE = /\btemplate\b/i;
const FORM_RE = /\b(sf-?\s?\d{2,4}\w?|sf424|form|budget|certification|assurances?|lobbying|disclosure|toolkit|checklist|faq|q&a|questions and answers|webinar|slides?|amendment log)\b/i;
const DOC_EXT_RE = /\.(pdf|docx?|txt)(\?|#|$)/i;

export function classifyDoc(name: string, description = ""): NoticeDoc["role"] {
  const t = `${name} ${description}`;
  if (TEMPLATE_RE.test(t)) return "template";
  if (NOTICE_RE.test(t) && !/\b(sf-?\s?\d|sf424)\b/i.test(t)) return "notice";
  if (FORM_RE.test(t)) return "form";
  return "other";
}

/** Only public http(s) hosts: no localhost, private ranges or bare IPs. */
export function isFetchableUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return false;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":")) return false;
    return h.includes(".");
  } catch { return false; }
}

/** URLs written in free text (a listing's description often says "see the full NOFO at ..."). */
export function urlsInText(text: string | null | undefined): string[] {
  const out = new Set<string>();
  for (const m of String(text ?? "").matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) out.add(m[0].replace(/[.,;:]+$/, ""));
  return [...out].filter(isFetchableUrl);
}

export interface FetchedDoc {
  kind: NoticeDoc["kind"];
  text: string;
  pages: number | null;
  title: string | null;
  /** Links on an HTML page: absolute URL and anchor text. */
  links: { url: string; text: string }[];
  finalUrl: string;
}

async function pdfText(bytes: Uint8Array): Promise<{ text: string; pages: number }> {
  const { getDocumentProxy, extractText } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes, { verbosity: 0 } as never);
  const { totalPages, text } = await extractText(pdf, { mergePages: true });
  return { text: String(text), pages: totalPages };
}

async function docxText(bytes: Uint8Array): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("word/document.xml")?.async("string");
  if (!xml) return "";
  return decodeEntities(xml.replace(/<w:tab\/>/g, "\t").replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "")).replace(/\n{3,}/g, "\n\n").trim();
}

function htmlLinks(html: string, base: string): { url: string; text: string }[] {
  const out: { url: string; text: string }[] = [];
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const url = new URL(decodeEntities(m[1]), base).toString();
      if (isFetchableUrl(url)) out.push({ url, text: decodeEntities(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 200) });
    } catch { /* bad href */ }
  }
  return out;
}

/** Download one URL and read its text (PDF, Word .docx, HTML or plain text). */
export async function fetchDocument(url: string): Promise<FetchedDoc> {
  if (!isFetchableUrl(url)) throw new Error("not a public web address");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/html;q=0.9,*/*;q=0.5" }, redirect: "follow", signal: ctl.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const len = Number(res.headers.get("content-length") || 0);
    if (len > MAX_BYTES) throw new Error(`too large (${Math.round(len / 1e6)} MB)`);
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > MAX_BYTES) throw new Error(`too large (${Math.round(buf.byteLength / 1e6)} MB)`);
    const type = (res.headers.get("content-type") || "").toLowerCase();
    const finalUrl = res.url || url;
    const head = String.fromCharCode(...buf.slice(0, 5));
    if (head.startsWith("%PDF") || type.includes("pdf")) {
      const { text, pages } = await pdfText(buf);
      return { kind: "pdf", text, pages, title: null, links: [], finalUrl };
    }
    if (head.startsWith("PK") && (type.includes("word") || /\.docx(\?|$)/i.test(finalUrl) || type.includes("octet") || !type)) {
      return { kind: "docx", text: await docxText(buf), pages: null, title: null, links: [], finalUrl };
    }
    const raw = new TextDecoder("utf-8", { fatal: false }).decode(buf);
    if (type.includes("html") || /^\s*<(!doctype|html)/i.test(raw)) {
      const body = raw.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, " ");
      const title = decodeEntities((body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim()) || null;
      return { kind: "html", text: stripHtml(body) ?? "", pages: null, title, links: htmlLinks(body, finalUrl), finalUrl };
    }
    if (type.startsWith("text/")) return { kind: "text", text: raw, pages: null, title: null, links: [], finalUrl };
    return { kind: "other", text: "", pages: null, title: null, links: [], finalUrl };
  } finally { clearTimeout(timer); }
}

export interface GatherResult {
  documents: NoticeDoc[];
  noticeText: string | null;
  errors: string[];
}

export interface GatherOptions {
  /** The listing's number, to recognize links to its own notice. */
  number?: string | null;
  title?: string;
  /** Most documents to download per listing. */
  maxFetches?: number;
  fetcher?: typeof fetchDocument;
}

const nameFromUrl = (u: string) => { try { return decodeURIComponent(new URL(u).pathname.split("/").filter(Boolean).pop() || new URL(u).hostname); } catch { return u; } };
const normUrl = (u: string) => u.replace(/#.*$/, "").replace(/\/$/, "").toLowerCase();

/**
 * Find and read the notice for a listing. Order: notice-like attachments, then the listing's
 * links (full announcement, URLs in the description), then links on those pages that look like
 * the notice (a PDF or Word file, NOFO/solicitation wording, or the listing's number), up to two
 * pages deep. Stops once a notice with real text has been read.
 */
export async function gatherNoticeDocs(hints: NoticeHints, opts: GatherOptions = {}): Promise<GatherResult> {
  const fetcher = opts.fetcher ?? fetchDocument;
  const maxFetches = opts.maxFetches ?? 6;
  const now = new Date().toISOString();
  const documents: NoticeDoc[] = [];
  const errors: string[] = [];
  const texts: string[] = [];
  const seen = new Set<string>();
  const num = (opts.number ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  let fetches = 0;
  let haveNotice = false;

  const record = (d: NoticeDoc) => { if (!documents.some((x) => normUrl(x.url) === normUrl(d.url))) documents.push(d); };

  // 1. Attachments: list all; download notice-like ones (and "other" PDFs if nothing better turns up).
  const atts = hints.attachments.map((a) => ({ ...a, role: classifyDoc(a.name, a.description ?? "") }));
  for (const a of atts) if (a.role === "template" || a.role === "form") record({ name: a.name, url: a.url, kind: /\.pdf$/i.test(a.name) ? "pdf" : /\.docx?$/i.test(a.name) ? "docx" : "other", role: a.role, from: "attachment", chars: 0, fetchedAt: now });
  const attQueue = [...atts.filter((a) => a.role === "notice"), ...atts.filter((a) => a.role === "other" && /\.(pdf|docx)$/i.test(a.name))];

  type Item = { url: string; name: string; from: NoticeDoc["from"]; depth: number; hint: string };
  const queue: Item[] = [
    ...attQueue.map((a) => ({ url: a.url, name: a.name, from: "attachment" as const, depth: 0, hint: `${a.name} ${a.description ?? ""}` })),
    ...hints.links.filter(isFetchableUrl).map((u) => ({ url: u, name: nameFromUrl(u), from: "link" as const, depth: 0, hint: u })),
  ];

  while (queue.length && fetches < maxFetches) {
    const it = queue.shift()!;
    if (seen.has(normUrl(it.url))) continue;
    seen.add(normUrl(it.url));
    // Once the notice is read, only finish other notice-like attachments (amendments, part 2).
    if (haveNotice && !(it.from === "attachment" && NOTICE_RE.test(it.hint))) continue;
    fetches++;
    try {
      const d = await fetcher(it.url);
      const text = d.text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
      if (d.kind === "html") {
        // A page: keep its text only if it reads like the notice itself; always look for links onward.
        const looksLikeNotice = text.length > 4000 && (NOTICE_RE.test(d.title ?? "") || (num.length >= 5 && text.toUpperCase().replace(/[^A-Z0-9]/g, "").includes(num)));
        record({ name: d.title || it.name, url: d.finalUrl, kind: "html", role: looksLikeNotice ? "notice" : "other", from: it.from, chars: looksLikeNotice ? text.length : 0, fetchedAt: now });
        if (looksLikeNotice) { texts.push(text); haveNotice = true; }
        if (it.depth < 2) {
          const scored = d.links
            .filter((l) => !seen.has(normUrl(l.url)))
            .map((l) => {
              const t = `${l.text} ${l.url}`;
              let s = 0;
              if (DOC_EXT_RE.test(l.url)) s += 2;
              if (NOTICE_RE.test(t)) s += 3;
              if (num.length >= 5 && t.toUpperCase().replace(/[^A-Z0-9]/g, "").includes(num)) s += 4;
              if (FORM_RE.test(l.text) || TEMPLATE_RE.test(l.text)) s -= 3;
              return { l, s };
            })
            .filter((x) => x.s >= 3)
            .sort((a, b) => b.s - a.s)
            .slice(0, 4);
          for (const { l } of scored) queue.splice(0, 0, { url: l.url, name: l.text || nameFromUrl(l.url), from: "page", depth: it.depth + 1, hint: `${l.text} ${l.url}` });
        }
        continue;
      }
      const role = it.from === "attachment" ? classifyDoc(it.name, it.hint) : DOC_EXT_RE.test(it.url) || d.kind === "pdf" || d.kind === "docx" ? (classifyDoc(it.name, it.hint) === "form" ? "form" : "notice") : "other";
      record({ name: it.name, url: it.url, kind: d.kind, role: role === "other" && text.length > 3000 ? "notice" : role, from: it.from, pages: d.pages, chars: text.length, fetchedAt: now });
      if (text.length > 1500 && role !== "form" && role !== "template") { texts.push(`[${it.name}]\n${text}`); haveNotice = true; }
    } catch (e) {
      const msg = (e as Error).name === "AbortError" ? "timed out" : (e as Error).message;
      errors.push(`${it.name}: ${msg}`);
      record({ name: it.name, url: it.url, kind: DOC_EXT_RE.test(it.url) ? (/\.pdf/i.test(it.url) ? "pdf" : "docx") : "other", role: it.from === "attachment" ? classifyDoc(it.name, it.hint) : "other", from: it.from, chars: 0, fetchedAt: now, error: msg.slice(0, 200) });
    }
  }
  const noticeText = texts.length ? condenseNotice(texts.join("\n\n")) : null;
  return { documents: documents.slice(0, 20), noticeText, errors };
}
