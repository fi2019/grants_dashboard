import { describe, expect, it } from "vitest";
import { agencyCheckDue, agencySite, applyAgencyCheck, autoCheckerFor, fromNihHit, parseNsfPage } from "../src/lib/sources/agency";
import type { AgencyCheck, NoticeDoc, Opportunity } from "../src/lib/types";

const page = (banner: string, extra = "") => `<html><body><nav>Home</nav><a>Print this Page</a><div>${banner}</div>
  <p>Important information for proposers and award recipients</p><h2>Synopsis of Program</h2><p>${"Program text. ".repeat(200)}</p>
  <p>Full Proposal Deadline(s) (due by 5 p.m. submitter's local time): January 26, 2027 A. Proposal Preparation</p>${extra}</body></html>`;
const URL1 = "https://www.nsf.gov/funding/opportunities/x/nsf20-544/solicitation";

describe("NSF solicitation pages", () => {
  it("reads an archived page and its replacement", () => {
    const r = parseNsfPage(page("Archived funding opportunity This solicitation is archived. The latest version is NSF 26-525 .", `<a href="/funding/opportunities/x/nsf26-525/solicitation">NSF 26-525</a>`), URL1);
    expect(r.status).toBe("archived");
    expect(r.latestVersion).toEqual({ number: "NSF 26-525", url: "https://www.nsf.gov/funding/opportunities/x/nsf26-525/solicitation" });
    expect(r.statusText).toContain("NSF 26-525");
    expect(r.documents?.[0]).toMatchObject({ name: "NSF 20-544 solicitation (nsf.gov)", role: "notice", from: "agency" });
    expect(r.noticeText).toContain("Synopsis of Program");
  });
  it("reads an active page and its due dates", () => {
    const r = parseNsfPage(page("Active funding opportunity This document is the current version."), URL1);
    expect(r.status).toBe("active");
    expect(r.deadlineText).toContain("January 26, 2027");
  });
  it("treats 'not currently accepting proposals' as closed", () => {
    const r = parseNsfPage(page("Not currently accepting proposals This program is awaiting a new solicitation and is not currently accepting proposals."), URL1);
    expect(r.status).toBe("closed");
    expect(r.statusText).toMatch(/awaiting a new solicitation/);
  });
});

describe("NIH Guide records", () => {
  const o = { number: "RFA-CA-27-019", closeDate: "2027-10-19T23:59:00.000Z", status: "posted" as const, title: "t" };
  const hit = { docnum: "RFA-CA-27-019", title: "t", type: "active", doctype: "RFA", reldate: "2026-05-21T00:00:00.000Z", expdate: "2027-10-20T00:00:00.000Z", opendate: "2026-06-01T00:00:00.000Z", filename: null };
  it("is active, with no difference when the dates agree", () => {
    const r = fromNihHit(o, hit);
    expect(r.status).toBe("active");
    expect(r.differences).toEqual([]);
    expect(r.url).toContain("searchguide");
  });
  it("flags an expired notice and a different date", () => {
    const r = fromNihHit(o, { ...hit, type: "expired", expdate: "2026-01-01T00:00:00.000Z", filename: "RFA-CA-27-019.html" });
    expect(r.status).toBe("closed");
    expect(r.url).toBe("https://grants.nih.gov/grants/guide/rfa-files/RFA-CA-27-019.html");
    expect(r.differences?.length).toBe(2);
  });
  it("treats a Grants.gov forecast missing from the Guide as a forecast, not as missing", () => {
    expect(fromNihHit({ ...o, status: "forecasted" as never }, null).status).toBe("forecast");
    expect(fromNihHit(o, null).status).toBe("not_found");
  });
});

describe("routing and scheduling", () => {
  it("picks the automatic checker by agency and number", () => {
    expect(autoCheckerFor({ agencyCode: "NSF", agency: "", number: "25-515" })).toBe("nsf");
    expect(autoCheckerFor({ agencyCode: "NSF", agency: "", number: "PD-23-221Y" })).toBe(null);
    expect(autoCheckerFor({ agencyCode: "HHS-NIH11", agency: "", number: "PAR-25-103" })).toBe("nih");
    expect(autoCheckerFor({ agencyCode: "DOE-GFO", agency: "", number: "DE-FOA-0003662" })).toBe("doe-exchange");
    expect(autoCheckerFor({ agencyCode: "DOE-GFO", agency: "", number: "DE-SOL-0001" })).toBe(null);
    expect(agencySite({ agencyCode: "DOC-EDA", agency: "" })?.domains).toContain("eda.gov");
  });
  it("is due when never checked, the listing changed, or the check is old", () => {
    const now = Date.parse("2026-12-10T00:00:00Z");
    const c = (at: string, rev?: string) => ({ checkedAt: at, status: "active", sourceRevision: rev } as AgencyCheck);
    expect(agencyCheckDue({} as Opportunity, 7, now)).toBe(true);
    expect(agencyCheckDue({ agencyCheck: c("2026-12-08T00:00:00Z", "a"), sourceRevision: "a" } as Opportunity, 7, now)).toBe(false);
    expect(agencyCheckDue({ agencyCheck: c("2026-12-08T00:00:00Z", "a"), sourceRevision: "b" } as Opportunity, 7, now)).toBe(true);
    expect(agencyCheckDue({ agencyCheck: c("2026-11-20T00:00:00Z") } as Opportunity, 7, now)).toBe(true);
  });
  it("records a status change and adds the agency's documents once", () => {
    const o = { documents: [], noticeText: null, changes: [], status: "posted" } as unknown as Opportunity;
    const doc = { name: "n", url: "https://www.nsf.gov/a", kind: "html", role: "notice", from: "agency", chars: 1, fetchedAt: "" } as NoticeDoc;
    const base = { checkedAt: "2026-12-01T00:00:00Z", by: "scan", method: "m", site: "nsf.gov", agencyName: "NSF", url: null, statusText: "s", documents: [doc] } as Omit<AgencyCheck, "status">;
    applyAgencyCheck(o, { ...base, status: "active", noticeText: "text" });
    expect(o.noticeText).toBe("text");
    expect(o.changes).toEqual([]);
    expect(applyAgencyCheck(o, { ...base, checkedAt: "2026-12-08T00:00:00Z", status: "archived", statusText: "Archived." }).changed).toBe(true);
    expect(o.documents).toHaveLength(1);
    expect(o.changes?.[0].what).toContain("Archived.");
  });
});
