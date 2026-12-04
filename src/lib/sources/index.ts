import { fetchDhsForecast } from "./dhs-apfs";
import { fetchDoeExchange } from "./doe-exchange";
import { fetchDoeScience } from "./doe-science";
import { fetchEnergyWerx } from "./energywerx";
import { fetchDetails, fetchGrantsGov } from "./grants-gov";
import type { SourceConnector } from "./types";

// Order matters: when the same announcement is on two sources, the first one fetched is kept and the others are linked to it.
// DOE eXCHANGE goes first: it is DOE's own system and the authoritative status for DOE announcements (a priority source).
export const CONNECTORS: SourceConnector[] = [
  { id: "doe-exchange", label: "DOE eXCHANGE", fetch: fetchDoeExchange },
  { id: "doe-sc", label: "DOE Office of Science", fetch: fetchDoeScience },
  { id: "energywerx", label: "EnergyWerx", fetch: fetchEnergyWerx },
  { id: "grants.gov", label: "Grants.gov", fetch: fetchGrantsGov, details: fetchDetails },
  { id: "dhs-apfs", label: "DHS acquisition forecast", fetch: fetchDhsForecast },
];

export function connectorFor(id: string): SourceConnector | undefined {
  return CONNECTORS.find((c) => c.id === id);
}

/** Sources ranked above the rest: their listings get a screening boost and win ties with duplicates. */
export const PRIORITY_SOURCES = new Set<string>(["doe-exchange"]);
