// Rank ladders per service, from the "Rank ML" sheet (Members Master), for the
// Dashboard's "By rank" chart in Hierarchy view.
//
// Each ladder is written junior to senior, in the sheet's order. BRO, MES and
// Police have no service in the sheet, so they are matched on category.
// DC in CRPF is not in the sheet; added on request (2026-12-29).
const LADDERS = {
  Army: "Sep, L/Nk, Nk, Hav, Nb Sub, Sub, Sub Maj, H/Lt, H/Capt, Lt, Capt, Maj, Lt Col, Col, Brig, Maj Gen, Lt Gen, Gen, Fd Mshl",
  Navy: "OS, LSM, PO, CPO, MCPO II, MCPO I, Sub Lt, Lt (IN), Lt Cdr, Cdr, Capt (IN), Cmde, R Adm, V Adm, Adm, Fleet Adm",
  "Air Force": "AC, LAC, Cpl, Sgt, JWO, WO, MWO, H/Fg Offr, H/Flt Lt, Fg Offr, Flt Lt, Sqn Ldr, Wg Cdr, Gp Capt, Air Cmde, AVM, Air Mshl, ACM, MIAF",
  "Assam Rifles": "Sep, Nk, Hav, Nb Sub, Sub, Sub Maj, H/Lt, H/Capt, Lt, Capt, Maj, Lt Col, Col, Brig, Maj Gen, Lt Gen",
  BSF: "Constable, HC, ASI, SI, Insp, DC, 2IC, Comdt, DIG, IG, ADG, SDG, DG",
  CISF: "Constable, HC, ASI, SI, Insp, Sub Maj, AC, DC, Comdt, Addl DIG, DIG, IG, ADG, DG",
  "Coast Guard": "Navik, Uttam Navik, Pradhan Navik, Adhikari, Uttam Adhikari, Pradhan Adhikari, AC, DC, Comdt, DIG, IG, ADG, DG",
  CRPF: "Constable, HC, ASI, SI, Insp, AC, DC, ASP, SP, SSP, DIG, IG, ADG, SDG, DG",
  ITBP: "Constable, HC, ASI, SI, Insp, Sub Maj, AC, DC, 2IC, Comdt, DIG, ADG, DG",
  SFF: "Sep, Nk, Hav, Nb Sub, Sub, Sub Maj, H/Lt, H/Capt, Lt, Capt, Maj, Lt Col, Col, Brig, Maj Gen",
  SSB: "Constable, HC, ASI, SI, Insp, AC, DC, Comdt, DIG, IG, ADG, SDG, DG",
  Police: "Constable, HC, ASI, SI, Insp, AC, ASP, SP, SSP, DIG, IG, ADG, SDG, DG",
  BRO: "Pioneer, LDC, UDC, Steno, JE, AE, AEE, EE, SE, Ch Eng, ADG, DG",
  MES: "Group D, Group C, JE, AEE, EE, SE, Ch Eng",
};

export const NOT_IN_HIERARCHY = "Not in the rank list";

// "Hav (Havildar)", "HAV" -> "hav"; "Lt  (IN)" -> "lt"; "L/Nk", "LNk" -> "lnk".
const rankKey = (rank) => String(rank || "").replace(/\(.*?\)/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

// Ranks saved under their full name instead of the sheet's short form.
const FULL_NAMES = new Map(Object.entries({
  sepoy: "sep", lancenaik: "lnk", naik: "nk", havildar: "hav", havaldar: "hav", naibsubedar: "nbsub",
  subedar: "sub", subedarmajor: "submaj", honylt: "hlt", honycapt: "hcapt",
  leadingseaman: "lsm", pettyofficer: "po", chiefpettyofficer: "cpo", ordinaryseaman: "os",
  headconstable: "hc", inspector: "insp", subinspector: "si",
}));

const GROUPS = Object.entries(LADDERS).map(([name, ladder]) => {
  const seniorFirst = ladder.split(", ").reverse();
  return { name, seniorFirst, byKey: new Map(seniorFirst.map((label) => [rankKey(label), label])) };
});
const GROUP_BY_NAME = new Map(GROUPS.map((group) => [group.name.toLowerCase(), group]));
const CATEGORY_GROUPS = new Set(["police", "bro", "mes"]);

const clean = (value) => String(value || "").trim().toLowerCase();

function findRank({ rank, service, category }) {
  const raw = rankKey(rank);
  const key = FULL_NAMES.get(raw) || raw;
  const names = CATEGORY_GROUPS.has(clean(category)) ? [clean(category), clean(service)] : [clean(service)];
  for (const name of names) {
    const group = GROUP_BY_NAME.get(name);
    const label = group?.byKey.get(key);
    if (label) return { group, label };
  }
  return null;
}

// [{ name, total, entries: [[rank, count], ...] }]: one block per service that
// has members, ranks senior to junior. Ranks that don't fit the member's
// service come last, most common first, so every ranked member is counted.
export function buildRankHierarchy(members) {
  const counts = new Map(); // group name -> Map(label -> count)
  const add = (name, label) => {
    if (!counts.has(name)) counts.set(name, new Map());
    const group = counts.get(name);
    group.set(label, (group.get(label) || 0) + 1);
  };
  for (const member of members) {
    if (!member.rank) continue;
    const found = findRank(member);
    if (found) add(found.group.name, found.label);
    else add(NOT_IN_HIERARCHY, [String(member.rank).trim(), String(member.service || "").trim()].filter(Boolean).join(" · "));
  }

  const toBlock = (name, entries) => ({ name, entries, total: entries.reduce((sum, [, count]) => sum + count, 0) });
  const blocks = GROUPS.filter((group) => counts.has(group.name)).map((group) => {
    const found = counts.get(group.name);
    return toBlock(group.name, group.seniorFirst.filter((label) => found.has(label)).map((label) => [label, found.get(label)]));
  });
  const rest = counts.get(NOT_IN_HIERARCHY);
  if (rest) blocks.push(toBlock(NOT_IN_HIERARCHY, [...rest].sort(([, a], [, b]) => b - a)));
  return blocks;
}
