// Members shortlisted or placed through recruitment, from the external recruitment
// tracker (records come from watchTrackerRecords in trackerCache.js).
//
// Used by the member filters:
//   - "Recruitment Client" / "Recruitment Profile": finalStatus "Joined" only.
//   - "Recruitment Industry" / "Recruitment Function": shortlisted or further
//     along, categorised by recruitmentCategories.js.
// Records are matched by userId; many have none, so those are matched by the
// last 10 digits of the mobile number instead.
import { phoneKey } from "./clientsJoined";
import { JOINED_STATUSES, SHORTLISTED_OR_LATER } from "./memberEngagement";
import { NOT_CLASSIFIED, functionForProfile, industryForClient } from "./recruitmentCategories";

export const EMPTY_RECRUITMENT_JOINED = {
  status: "loading", // "loading" | "ready" | "failed"
  clientNames: [],
  profileNames: [],
  byUserId: new Map(),
  byPhone: new Map(),
  industries: [],
  functions: [],
  // member -> [{ industry, func (lowercased), placed }], one per tracker record
  outcomesByUserId: new Map(),
  outcomesByPhone: new Map(),
};

// "Admin Manager, Kolkata" -> ["Admin Manager", "Kolkata"]
const splitNames = (value) =>
  String(value || "")
    .split(",")
    .map((name) => name.replace(/\s+/g, " ").trim())
    .filter(Boolean);

export function buildRecruitmentJoined(records) {
  // lowercased name -> first spelling seen, so "Sharda containers" and
  // "Sharda Containers" are one option.
  const clients = new Map();
  const profiles = new Map();
  const byUserId = new Map();
  const byPhone = new Map();
  const industries = new Set();
  const functions = new Set();
  const outcomesByUserId = new Map();
  const outcomesByPhone = new Map();

  records.forEach((record) => {
    const status = String(record?.finalStatus || "").trim().toLowerCase();
    if (!SHORTLISTED_OR_LATER.has(status)) return;
    const memberKey = record.userId || phoneKey(record.mobileNumber);
    if (!memberKey) return;

    const industry = industryForClient(record.clientName);
    const func = functionForProfile(record.profileName);
    industries.add(industry);
    functions.add(func);
    const outcomes = record.userId ? outcomesByUserId : outcomesByPhone;
    outcomes.set(memberKey, [
      ...(outcomes.get(memberKey) || []),
      { industry: industry.toLowerCase(), func: func.toLowerCase(), placed: JOINED_STATUSES.has(status) },
    ]);

    if (status !== "joined") return;
    const map = record.userId ? byUserId : byPhone;
    const entry = map.get(memberKey) || { clients: new Set(), profiles: new Set() };
    const addNames = (value, options, names) =>
      splitNames(value).forEach((name) => {
        const lower = name.toLowerCase();
        if (!options.has(lower)) options.set(lower, name);
        names.add(lower);
      });
    addNames(record.clientName, clients, entry.clients);
    addNames(record.profileName, profiles, entry.profiles);
    map.set(memberKey, entry);
  });

  const toSorted = (options) => Array.from(options.values()).sort((a, b) => a.localeCompare(b));
  // Alphabetical, with "Not classified" last.
  const toCategoryOptions = (set) =>
    Array.from(set).sort((a, b) => (a === NOT_CLASSIFIED) - (b === NOT_CLASSIFIED) || a.localeCompare(b));
  return {
    status: "ready",
    clientNames: toSorted(clients),
    profileNames: toSorted(profiles),
    byUserId,
    byPhone,
    industries: toCategoryOptions(industries),
    functions: toCategoryOptions(functions),
    outcomesByUserId,
    outcomesByPhone,
  };
}

// Whether one of the member's tracker records fits the selected industries AND
// functions together (an empty selection fits anything). With placedOnly, only
// records where they joined count — so "placed" + an industry doesn't match
// someone placed in one industry and merely shortlisted in another.
export function matchesRecruitmentOutcome(member, { industries = [], functions = [], placedOnly = false }, data) {
  const fits = (outcome) =>
    (!placedOnly || outcome.placed) &&
    (!industries.length || industries.includes(outcome.industry)) &&
    (!functions.length || functions.includes(outcome.func));
  return Boolean(
    data.outcomesByUserId.get(member.id)?.some(fits) || data.outcomesByPhone.get(phoneKey(member.phone_number))?.some(fits)
  );
}

// Whether a member joined under any of the given lowercased names.
// `field` is "clients" or "profiles".
export function matchesRecruitmentJoined(member, field, values, data) {
  const entries = [data.byUserId.get(member.id), data.byPhone.get(phoneKey(member.phone_number))];
  return entries.some((entry) => entry && values.some((value) => entry[field].has(value)));
}
