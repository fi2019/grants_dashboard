import { describe, expect, it } from "vitest";
import { classifyDoc, condenseNotice, gatherNoticeDocs, isFetchableUrl, urlsInText, type FetchedDoc } from "../src/lib/sources/documents";

const page = (links: { url: string; text: string }[], text = "Program page"): FetchedDoc => ({ kind: "html", text, pages: null, title: "Funding program", links, finalUrl: "https://agency.gov/program" });
const pdf = (text: string): FetchedDoc => ({ kind: "pdf", text, pages: 30, title: null, links: [], finalUrl: "" });

describe("notice documents", () => {
  it("labels attachments", () => {
    expect(classifyDoc("FY27 B2S NOFO.pdf")).toBe("notice");
    expect(classifyDoc("SF424A-V1.0.pdf", "SF424A Budget Form")).toBe("form");
    expect(classifyDoc("Scope of Work Template.docx")).toBe("template");
    expect(classifyDoc("Broad Agency Announcement HR001127S0001.pdf")).toBe("notice");
  });

  it("only fetches public web addresses", () => {
    expect(isFetchableUrl("https://www.eda.gov/x.pdf")).toBe(true);
    expect(isFetchableUrl("http://localhost:8080/")).toBe(false);
    expect(isFetchableUrl("http://10.0.0.5/a.pdf")).toBe(false);
    expect(isFetchableUrl("file:///etc/passwd")).toBe(false);
    expect(urlsInText("See the full NOFO at https://agency.gov/nofo.pdf. Questions: info@agency.gov")).toEqual(["https://agency.gov/nofo.pdf"]);
  });

  it("reads the NOFO attachment and lists templates without downloading them", async () => {
    const got: string[] = [];
    const r = await gatherNoticeDocs({ attachments: [
      { name: "FY27 B2S NOFO.pdf", url: "https://g.gov/att/1", description: "Notice of Funding Opportunity" },
      { name: "Budget Narrative Template.xlsx", url: "https://g.gov/att/2" },
    ], links: [] }, { fetcher: async (u) => { got.push(u); return pdf("Eligible applicants include nonprofits. ".repeat(100)); } });
    expect(got).toEqual(["https://g.gov/att/1"]);
    expect(r.documents.map((d) => [d.name, d.role, d.chars > 0])).toEqual([["Budget Narrative Template.xlsx", "template", false], ["FY27 B2S NOFO.pdf", "notice", true]]);
    expect(r.noticeText).toContain("Eligible applicants");
  });

  it("follows a listing's link to an agency page and on to the NOFO PDF", async () => {
    const r = await gatherNoticeDocs({ attachments: [], links: ["https://agency.gov/program"] }, {
      number: "ABC-2027-001",
      fetcher: async (u) => u === "https://agency.gov/program"
        ? page([{ url: "https://agency.gov/apply-faq", text: "FAQ" }, { url: "https://agency.gov/docs/abc-2027-001.pdf", text: "Notice of Funding Opportunity" }, { url: "https://agency.gov/sf424.pdf", text: "SF-424 form" }])
        : pdf(`ABC-2027-001 Notice of Funding Opportunity. ${"Requirements. ".repeat(200)}`),
    });
    const notice = r.documents.find((d) => d.role === "notice");
    expect(notice).toMatchObject({ url: "https://agency.gov/docs/abc-2027-001.pdf", from: "page" });
    expect(r.noticeText).toContain("ABC-2027-001");
    expect(r.documents.some((d) => d.url.includes("sf424"))).toBe(false);
  });

  it("records a document it couldn't read instead of failing", async () => {
    const r = await gatherNoticeDocs({ attachments: [{ name: "NOFO.pdf", url: "https://g.gov/att/9" }], links: [] }, { fetcher: async () => { throw new Error("HTTP 503"); } });
    expect(r.documents[0]).toMatchObject({ role: "notice", error: "HTTP 503", chars: 0 });
    expect(r.noticeText).toBeNull();
    expect(r.errors[0]).toContain("HTTP 503");
  });

  it("condenses a long notice but keeps the opening and the key sections", () => {
    const filler = (n: number) => "Background text about the program. ".repeat(n);
    const nofo = `Program description. ${filler(1500)} C. Eligibility Information. Eligible applicants: nonprofits with 501(c)(3) status. ${filler(1500)} Cost sharing is not required. ${filler(1500)} E. Application Review Information. Evaluation criteria: merit 40%. ${filler(1500)}`;
    const c = condenseNotice(nofo, 30000);
    expect(nofo.length).toBeGreaterThan(150000);
    expect(c.length).toBeLessThanOrEqual(30200);
    expect(c.startsWith("Program description.")).toBe(true);
    for (const t of ["Eligible applicants: nonprofits", "Cost sharing is not required", "Evaluation criteria: merit 40%"]) expect(c).toContain(t);
  });
});
