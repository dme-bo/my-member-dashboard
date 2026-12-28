// "Branch" filter: the member's arm / corps / branch (users doc `branch`).
//
// The same branch is stored several ways ("Inf", "INF", "INF (Infantry)",
// "inf"), so each is turned into one label. A value not listed here is shown
// as it was entered.

// Lower-case text before any brackets -> label.
const BRANCH_LABELS = new Map(Object.entries({
  "inf": "Infantry",
  "mech inf": "Mechanised Infantry",
  "armd": "Armoured Corps",
  "arty": "Artillery",
  "aad": "Army Air Defence (AAD)",
  "engrs": "Engineers (Engrs)",
  "signals": "Signals",
  "avn": "Aviation",
  "eme": "Electronics & Mechanical Engineers (EME)",
  "asc": "Army Service Corps (ASC)",
  "aoc": "Army Ordnance Corps (AOC)",
  "amc": "Army Medical Corps (AMC)",
  "aec": "Army Education Corps (AEC)",
  "intcorps": "Intelligence Corps",
  "int corps": "Intelligence Corps",
  "cmp": "Corps of Military Police (CMP)",
  "rvc": "Remount & Veterinary Corps (RVC)",
  "aps": "Army Postal Service (APS)",
  "dsc": "Defence Security Corps (DSC)",
  "mfs": "Military Farms Service (MFS)",
  "ta": "Territorial Army (TA)",
  "para cdo": "Para Commando",
  // Navy
  "exec": "Executive",
  "engg": "Engineering (Engg)",
  "elect": "Electrical",
  // Navy / Air Force
  "edn": "Education",
  "med": "Medical",
}));

const NO_BRANCH = new Set(["none", "na", "n/a", "nil", "-"]);

// The member's branch label, or "" when none is recorded.
export function getBranchLabel(value) {
  const raw = String(value || "").replace(/\s+/g, " ").trim();
  if (!raw || NO_BRANCH.has(raw.toLowerCase())) return "";
  // Air Force: "Tech Electrical ( Non-Aircraft )" = "Tech Electrical - Non-Aircraft".
  const tech = raw.match(/^tech (electrical|mechanical)\b.*?(non-)?aircraft/i);
  if (tech) {
    const kind = tech[1].toLowerCase() === "electrical" ? "Electrical" : "Mechanical";
    return `Tech ${kind} - ${tech[2] ? "Non-Aircraft" : "Aircraft"}`;
  }
  const short = raw.replace(/\(.*?\)/g, "").trim().toLowerCase();
  return BRANCH_LABELS.get(short) || raw;
}
