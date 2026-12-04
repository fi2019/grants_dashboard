import { describe, expect, it } from "vitest";
import { fromExchange } from "../src/lib/sources/agency";
import { easternIso, exchangeOpportunities, parseExchangePage } from "../src/lib/sources/doe-exchange";
import { parseScOpen, scDate } from "../src/lib/sources/doe-science";
import { screen } from "../src/lib/screening/criteria";

const foa = (id: string, num: string, title: string, type: string, status = "Open", extra = {}) => ({ $id: id, FoaId: `g-${id}`, FoaNumber: num, FoaTitle: title, Description: "<p>Grid resilience &amp; cybersecurity for utilities.</p>", FOATypeName: type, OrganizationName: "OE", SubProgramOfficeName: "None", TechOfficeName: "None", AnnouncementStatus: status, ApprovedForPublicDate: "2026-10-01T09:00:00", ModifiedDate: "2026-11-01T10:00:00", ...extra });
const page = `<script>const dbFOAList = ${JSON.stringify([
  foa("1", "DE-FOA-0003641", "Grid Supply Chain Alternatives (SCALED)", "Notice Of Funding Opportunity (NOFO)"),
  { $ref: "1" },
  foa("2", "TPL-0000080", "Teaming Partner List for NOFO DE-FOA-0003641 (SCALED)", "Teaming Partner List"),
  foa("3", "DE-FOA-0003662", "NOI: PROSPECT", "Notice of Intent to Publish Announcement (NOI)"),
  foa("4", "DE-LC-000L130", "Lab call", "Lab Call (LC)"),
  foa("5", "DE-FOA-0003000", "Old one", "Notice Of Funding Opportunity (NOFO)", "Archived"),
])} || [];
const dbOrganizations = [{"OrganizationId":5,"Name":"OE","FullName":"Office of Electricity (OE)","IsDeleted":false}];
const dbfoaListDetails = ${JSON.stringify([
  { $id: "9", FoaId: "g-1", TopicName: "Topic Area 1: Refurbishment", ConceptPaperUpldDeadline: "2026-11-20T17:00:00", FullAppSubmissionDeadline: "2027-02-08T17:00:00" },
  { $id: "10", FoaId: "g-1", TopicName: "Topic Area 2: Alternatives", ConceptPaperUpldDeadline: "2026-11-20T17:00:00", FullAppSubmissionDeadline: "2027-02-08T17:00:00" },
])};</script>`;

describe("DOE eXCHANGE", () => {
  const data = parseExchangePage(page);
  it("reads the embedded lists and skips $ref copies", () => {
    expect(data.foas).toHaveLength(5);
    expect(data.topics).toHaveLength(2);
  });
  it("keeps open NOFOs and NOIs, attaches teaming lists, and skips lab calls and archived items", () => {
    const ops = exchangeOpportunities(data, "2026-12-04T00:00:00Z");
    expect(ops.map((o) => o.number)).toEqual(["DE-FOA-0003641", "DE-FOA-0003662"]);
    const [nofo, noi] = ops;
    expect(nofo.status).toBe("posted");
    expect(noi.status).toBe("forecasted");
    expect(nofo.closeDate).toBe("2027-02-08T22:00:00.000Z");
    expect(nofo.agency).toContain("Office of Electricity");
    expect(nofo.description).toContain("Teaming Partner List");
    expect(nofo.description).toContain("Topic Area 1: Refurbishment");
    expect(nofo.description).toContain("Grid resilience & cybersecurity");
  });
  it("converts Eastern times", () => {
    expect(easternIso("2026-07-01T17:00:00")).toBe("2026-07-01T21:00:00.000Z");
    expect(easternIso(null)).toBe(null);
  });
  it("confirms DOE listings against eXCHANGE", () => {
    const c = fromExchange({ number: "DE-FOA-0003662", closeDate: "2027-01-15T00:00:00Z", status: "posted" }, data);
    expect(c.status).toBe("forecast");
    expect(c.differences?.[0]).toMatch(/isn't open there yet/);
    const n = fromExchange({ number: "DE-FOA-0003641", closeDate: "2027-02-08T22:00:00Z", status: "posted" }, data);
    expect(n.status).toBe("active");
    expect((n.documents ?? []).map((d) => d.name)).toContain("Teaming Partner List: Teaming Partner List for NOFO DE-FOA-0003641 (SCALED)");
    expect(fromExchange({ number: "DE-FOA-0009999", closeDate: null, status: "posted" }, data).status).toBe("unknown");
  });
  it("ranks eXCHANGE listings higher", () => {
    const o = { title: "Grid", description: "energy", eligibilityText: null, costSharing: null, closeDate: null, agency: "DOE" };
    const plain = screen(o), prio = screen({ ...o, source: "doe-exchange" }), linked = screen({ ...o, alsoListedAt: [{ source: "doe-exchange" }] });
    expect(prio.preScore).toBeGreaterThan(plain.preScore);
    expect(linked.preScore).toBe(prio.preScore);
    expect(prio.signals[0]).toMatch(/eXCHANGE/);
  });
});

describe("DOE Office of Science", () => {
  const html = `<div class="research"><article class="article_preview funding_preview w-col-4">
    <div class="article_content "><h3 class="title"><a href="/-/media/grants/pdf/foas/2027/DEFOA0003673000001.pdf" title="x" class="pdf">Genesis Mission Graduate Fellowship Pilot</a></h3>
    <div class="announcement_number"><span class="announcement_number announcement_detail_left">Announcement Number: </span>
      DE-FOA-0003673</div>
    <div class="funding_postdate"><span class="funding_post_date announcement_detail_left">Post Date: </span> 10/8/2026 </div>
    <div class="funding_closedate"><span class="funding_close_date announcement_detail_left">Close Date: </span>
      1/12/2027 11:59:00 PM</div>
    <div class="funding_notes"><p class="summary"><ul><li><a href="/-/media/grants/pdf/foas/2027/DEFOA0003673000001-Part-2.pdf" class="pdf">DE-FOA-0003673 Part 2</a></li>
    <li>Letters of intent must be submitted by November 9, 2026.</li></ul></p></div></div></article>
    <article class="article_preview funding_preview w-col-4"><div class="article_content "><h3 class="title"><a href="/x.pdf">Lab thing</a></h3>
    <div class="announcement_number"><span class="announcement_number announcement_detail_left">Announcement Number: </span>LAB 27-3645</div></div></article></div>`;
  it("reads each card", () => {
    const [c, lab] = parseScOpen(html);
    expect(c.number).toBe("DE-FOA-0003673");
    expect(c.pdf).toBe("https://science.osti.gov/-/media/grants/pdf/foas/2027/DEFOA0003673000001.pdf");
    expect(c.close).toBe("2027-01-13T04:59:00.000Z");
    expect(c.notes[1]).toMatch(/Letters of intent/);
    expect(c.links[0].url).toMatch(/Part-2\.pdf$/);
    expect(lab.number).toBe("LAB 27-3645");
  });
  it("parses dates", () => {
    expect(scDate("10/8/2026")).toBe("2026-10-09T03:59:00.000Z");
  });
});
