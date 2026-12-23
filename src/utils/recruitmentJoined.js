// Members who joined a job through recruitment, from the external recruitment
// tracker (records come from watchTrackerRecords in trackerCache.js).
//
// Used by the "Recruitment Client" / "Recruitment Profile" member filters.
// Only finalStatus "Joined" counts. Records are matched by userId; about half
// of the joined records have none, so those are matched by the last 10 digits
// of the mobile number instead.
import { phoneKey } from "./clientsJoined";

export const EMPTY_RECRUITMENT_JOINED = {
  status: "loading", // "loading" | "ready" | "failed"
  clientNames: [],
  profileNames: [],
  byUserId: new Map(),
  byPhone: new Map(),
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

  records.forEach((record) => {
    if (String(record?.finalStatus || "").trim().toLowerCase() !== "joined") return;
    const map = record.userId ? byUserId : byPhone;
    const memberKey = record.userId || phoneKey(record.mobileNumber);
    if (!memberKey) return;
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
  return { status: "ready", clientNames: toSorted(clients), profileNames: toSorted(profiles), byUserId, byPhone };
}

// Whether a member joined under any of the given lowercased names.
// `field` is "clients" or "profiles".
export function matchesRecruitmentJoined(member, field, values, data) {
  const entries = [data.byUserId.get(member.id), data.byPhone.get(phoneKey(member.phone_number))];
  return entries.some((entry) => entry && values.some((value) => entry[field].has(value)));
}
