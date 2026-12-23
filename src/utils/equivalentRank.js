// "Equivalent Rank" filter: groups the same level across Army / Navy / Air
// Force / CAPF (from the Equivalent Rank sheet), e.g. Havildar, Petty Officer,
// Sergeant and Head Constable are all "Hav / PO / Sgt / HC".
//
// Ranks are stored many ways ("Hav", "Hav (Havildar)", "HAV", "L/Nk", "LNk",
// "Lance Naik"), so the rank is normalised first. "Capt" and "Lt" mean
// different levels in the Navy (Capt (IN) = Col; Lt (IN) = Army Capt), so the
// member's service decides those. Civilian grades (LDC, JE, Group C, ...) and
// unknown ranks get no equivalent rank.

// Senior to junior — the order the filter options are shown in.
export const EQUIVALENT_RANKS = [
  "Fd Marshal / Adm of Fleet / MIAF",
  "Gen / Adm / ACM / DG",
  "Lt Gen / V Adm / Air Mshl / Addl DG",
  "Maj Gen / R Adm / AVM / IG",
  "Brig / Cmde / Air Cmde / DIG",
  "Col / Capt (IN) / Gp Capt / Comdt",
  "Lt Col / Cdr / Wg Cdr / 2IC",
  "Maj / Lt Cdr / Sqn Ldr / DC",
  "Capt / Lt (IN) / Flt Lt / Asst Comdt",
  "Lt / Sub Lt / Fg Offr",
  "Hony Capt / Hony Lt (Honorary)",
  "Sub Maj / MCPO I / MWO / Insp",
  "Sub / MCPO II / WO / SI",
  "Nb Sub / CPO / JWO / ASI",
  "Hav / PO / Sgt / HC",
  "Nk / LS / Cpl",
  "L/Nk / Sea I / LAC",
  "Sep / Sea II / AC / Ct",
];

const [
  FIELD_MARSHAL, GENERAL, LT_GENERAL, MAJ_GENERAL, BRIGADIER, COLONEL, LT_COLONEL,
  MAJOR, CAPTAIN, LIEUTENANT, HONORARY, SUB_MAJOR, SUBEDAR, NAIB_SUBEDAR,
  HAVILDAR, NAIK, LANCE_NAIK, SEPOY,
] = EQUIVALENT_RANKS;

// Normalised rank -> level. Keys: lower case, no dots, "/" "-" "_" as spaces.
const RANK_LEVELS = new Map(Object.entries({
  // Field Marshal and equivalents
  "field marshal": FIELD_MARSHAL, "fd marshal": FIELD_MARSHAL, "admiral of the fleet": FIELD_MARSHAL,
  "miaf": FIELD_MARSHAL, "marshal of the indian air force": FIELD_MARSHAL, "marshal of the air force": FIELD_MARSHAL,
  // General
  "gen": GENERAL, "general": GENERAL, "adm": GENERAL, "admiral": GENERAL, "acm": GENERAL,
  "air chief marshal": GENERAL, "dg": GENERAL, "director general": GENERAL,
  // Lt General
  "lt gen": LT_GENERAL, "lieutenant general": LT_GENERAL, "v adm": LT_GENERAL, "vadm": LT_GENERAL,
  "vice admiral": LT_GENERAL, "air mshl": LT_GENERAL, "air marshal": LT_GENERAL, "addl dg": LT_GENERAL,
  "adg": LT_GENERAL, "spl dg": LT_GENERAL, "special dg": LT_GENERAL, "additional dg": LT_GENERAL,
  // Maj General
  "maj gen": MAJ_GENERAL, "major general": MAJ_GENERAL, "r adm": MAJ_GENERAL, "radm": MAJ_GENERAL,
  "rear admiral": MAJ_GENERAL, "avm": MAJ_GENERAL, "air vice marshal": MAJ_GENERAL, "ig": MAJ_GENERAL,
  "inspector general": MAJ_GENERAL,
  // Brigadier
  "brig": BRIGADIER, "brigadier": BRIGADIER, "cmde": BRIGADIER, "commodore": BRIGADIER,
  "air cmde": BRIGADIER, "air commodore": BRIGADIER, "dig": BRIGADIER, "deputy inspector general": BRIGADIER,
  // Colonel ("capt (in)" handled with the service below)
  "col": COLONEL, "colonel": COLONEL, "gp capt": COLONEL, "group captain": COLONEL,
  "comdt": COLONEL, "commandant": COLONEL,
  // Lt Colonel
  "lt col": LT_COLONEL, "lieutenant colonel": LT_COLONEL, "cdr": LT_COLONEL, "commander": LT_COLONEL,
  "wg cdr": LT_COLONEL, "wing commander": LT_COLONEL, "2ic": LT_COLONEL, "second in command": LT_COLONEL,
  // Major
  "maj": MAJOR, "major": MAJOR, "lt cdr": MAJOR, "lieutenant commander": MAJOR, "sqn ldr": MAJOR,
  "squadron leader": MAJOR, "dc": MAJOR, "deputy commandant": MAJOR,
  // Captain
  "flt lt": CAPTAIN, "flight lieutenant": CAPTAIN, "asst comdt": CAPTAIN, "assistant commandant": CAPTAIN,
  // Lieutenant
  "sub lt": LIEUTENANT, "sub lieutenant": LIEUTENANT, "fg offr": LIEUTENANT, "flying officer": LIEUTENANT,
  // Honorary commissions (granted to JCOs / Warrant Officers)
  "h capt": HONORARY, "hony capt": HONORARY, "hon capt": HONORARY, "honorary captain": HONORARY,
  "h lt": HONORARY, "hony lt": HONORARY, "hon lt": HONORARY, "honorary lieutenant": HONORARY,
  "h fg offr": HONORARY, "honorary flying officer": HONORARY,
  "h flt lt": HONORARY, "honorary flight lieutenant": HONORARY,
  // Subedar Major
  "sub maj": SUB_MAJOR, "subedar major": SUB_MAJOR, "mcpo i": SUB_MAJOR, "mcpo 1": SUB_MAJOR,
  "master chief petty officer i": SUB_MAJOR, "master chief petty officer 1st class": SUB_MAJOR,
  "mwo": SUB_MAJOR, "master warrant officer": SUB_MAJOR, "insp": SUB_MAJOR, "inspector": SUB_MAJOR,
  // Subedar (plain "MCPO" without a class is counted here)
  "sub": SUBEDAR, "subedar": SUBEDAR, "mcpo ii": SUBEDAR, "mcpo 2": SUBEDAR, "mcpo": SUBEDAR,
  "master chief petty officer ii": SUBEDAR, "master chief petty officer 2nd class": SUBEDAR,
  "wo": SUBEDAR, "warrant officer": SUBEDAR, "warrrant officer": SUBEDAR, "si": SUBEDAR, "sub inspector": SUBEDAR,
  // Naib Subedar
  "nb sub": NAIB_SUBEDAR, "naib subedar": NAIB_SUBEDAR, "cpo": NAIB_SUBEDAR, "chief petty officer": NAIB_SUBEDAR,
  "jwo": NAIB_SUBEDAR, "junior warrant officer": NAIB_SUBEDAR, "asi": NAIB_SUBEDAR,
  "assistant sub inspector": NAIB_SUBEDAR,
  // Havildar (Coast Guard: Pradhan Navik)
  "hav": HAVILDAR, "havildar": HAVILDAR, "po": HAVILDAR, "petty officer": HAVILDAR, "sgt": HAVILDAR,
  "sergeant": HAVILDAR, "hc": HAVILDAR, "head constable": HAVILDAR, "pradhan navik": HAVILDAR,
  // Naik (Coast Guard: Uttam Navik)
  "nk": NAIK, "naik": NAIK, "ls": NAIK, "lsm": NAIK, "leading seaman": NAIK, "cpl": NAIK, "corporal": NAIK,
  "uttam navik": NAIK,
  // Lance Naik
  "l nk": LANCE_NAIK, "lnk": LANCE_NAIK, "lance naik": LANCE_NAIK, "sea i": LANCE_NAIK, "seaman i": LANCE_NAIK,
  "lac": LANCE_NAIK, "leading aircraftman": LANCE_NAIK,
  // Sepoy (Coast Guard: Navik; plain "Constable" counted here)
  "sep": SEPOY, "sepoy": SEPOY, "sea ii": SEPOY, "seaman ii": SEPOY, "os": SEPOY, "ordinary seaman": SEPOY,
  "sailor": SEPOY, "ac": SEPOY, "air craftsman": SEPOY, "aircraftman": SEPOY, "ct": SEPOY,
  "constable": SEPOY, "navik": SEPOY,
}));

const normalise = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/[/_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const isNavy = (service) => /navy|\bin\b/i.test(String(service || ""));

// The member's equivalent rank level, or "" when the rank is unknown/civilian.
export function getEquivalentRank(rank, service) {
  const raw = String(rank || "").trim();
  if (!raw) return "";
  const navalSuffix = /\(\s*in\s*\)/i.test(raw); // "Capt (IN)", "Lt (IN)"
  const full = normalise(raw);
  // "Hav (Havildar)" -> try the text before the brackets, then the text inside.
  const outside = normalise(raw.replace(/\(.*?\)/g, ""));
  const inside = normalise((raw.match(/\((.*?)\)/) || [])[1]);

  for (const key of [outside, inside, full]) {
    if (!key || key === "in") continue;
    if (key === "capt" || key === "captain") return navalSuffix || isNavy(service) ? COLONEL : CAPTAIN;
    if (key === "lt" || key === "lieutenant") return navalSuffix || isNavy(service) ? CAPTAIN : LIEUTENANT;
    // "AC" is Aircraftman in the Air Force, Assistant Commandant in the CAPFs.
    if (key === "ac" && service && !/air/i.test(service)) return CAPTAIN;
    const level = RANK_LEVELS.get(key);
    if (level) return level;
  }
  return "";
}
