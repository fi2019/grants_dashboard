import { describe, expect, it } from "vitest";
import { findDuplicate, normNumber, titleSimilarity } from "../src/lib/dedupe";

const rec = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: "FY2027 Build to Scale Program", agency: "Economic Development Administration", number: null, closeDate: null, urls: [], ...extra });

describe("duplicate detection", () => {
  it("matches the same notice number regardless of dashes, spaces and case", () => {
    expect(normNumber("EDA-HDQ-OIE-2027-23784")).toBe("EDAHDQOIE202723784");
    const m = findDuplicate(rec("new", { number: "eda hdq oie 2027 23784" }), [rec("old", { number: "EDA-HDQ-OIE-2027-23784", title: "Something else" })]);
    expect(m).toMatchObject({ id: "old", reason: expect.stringContaining("same notice number") });
  });

  it("matches a shared notice document but not a shared site or search page", () => {
    const pdf = "https://www.eda.gov/files/fy27-b2s-nofo.pdf";
    expect(findDuplicate(rec("a", { title: "A", urls: [pdf] }), [rec("b", { title: "B", urls: [pdf.replace("www.", "")] })])?.reason).toBe("same notice document or page");
    expect(findDuplicate(rec("a", { title: "A", urls: ["https://www.grants.gov/"] }), [rec("b", { title: "B", urls: ["https://grants.gov"] })])).toBeNull();
  });

  it("ignores a page several records share, and a program page across years", () => {
    const forecast = "https://www.dhs.gov/advance-acquisition-planning-forecast-contract-opportunities";
    const pool = [rec("f1", { title: "Cyber Security Support Services", urls: [forecast] }), rec("f2", { title: "OrchestrateSI", urls: [forecast] })];
    expect(findDuplicate(rec("f3", { title: "Microsoft 365 Management", urls: [forecast] }), pool)).toBeNull();
    const program = "https://www.eda.gov/funding/programs/public-works";
    expect(findDuplicate(rec("pw25", { title: "FY 2025 Public Works", number: "EDA-2025-PWEA", closeDate: "2025-12-31", urls: [program] }),
      [rec("team23", { kind: "manual", title: "EDA PWEA 2023", number: null, closeDate: "2023-06-30", urls: [program] })])).toBeNull();
    expect(findDuplicate(rec("pw25", { title: "FY 2025 Public Works", closeDate: "2025-12-31", urls: [program] }),
      [rec("team25", { kind: "manual", title: "Public Works 2025 (team copy)", closeDate: "2025-12-31", urls: [program] })])?.reason).toBe("same notice page");
  });

  it("matches near-identical titles from the same agency and deadline, and tells the team's records apart", () => {
    const m = findDuplicate(rec("dhs", { title: "Build to Scale Program FY2027", closeDate: "2027-02-26T23:59:00.000Z" }),
      [rec("m-1", { kind: "manual", closeDate: "2027-02-26" })]);
    expect(m).toMatchObject({ id: "m-1", kind: "manual", reason: "same title and agency" });
  });

  it("keeps yearly repeats apart: different numbers or different deadlines", () => {
    expect(findDuplicate(rec("a", { number: "EDA-2027-1" }), [rec("b", { number: "EDA-2026-9" })])).toBeNull();
    expect(findDuplicate(rec("a", { closeDate: "2027-02-26" }), [rec("b", { closeDate: "2026-02-20" })])).toBeNull();
  });

  it("doesn't match different programs at the same agency", () => {
    expect(titleSimilarity("Build to Scale Program", "Tech Hubs Program Phase 2")).toBeLessThan(0.5);
    expect(findDuplicate(rec("a"), [rec("b", { title: "Regional Technology and Innovation Hubs" })])).toBeNull();
  });
});
