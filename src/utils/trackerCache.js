// Recruitment tracker data for the Members list (placed / shortlisted counts and
// the Recruitment filters), kept in the browser across page refreshes.
//
// The feed can take ~40s, so the last copy is shown immediately while a fresh
// one always loads in the background (stale-while-revalidate, same approach as
// memberCache.js). Only shortlisted-or-later records, and only the fields those
// features read, are stored — ~150 records instead of the full ~10k.
import { loadCandidateStatusRecords } from "./applicationCache";
import { readSnapshot, writeSnapshot } from "./memberCache";
import { SHORTLISTED_OR_LATER } from "./memberEngagement";

const CACHE_KEY = "tracker-records-v1"; // bump when the stored fields change

const toStoredRecords = (records) =>
  records
    .filter((record) => SHORTLISTED_OR_LATER.has(String(record?.finalStatus || "").trim().toLowerCase()))
    .map(({ userId, mobileNumber, clientName, profileName, finalStatus }) => ({
      userId: userId ?? null,
      mobileNumber: mobileNumber ?? null,
      clientName: clientName ?? null,
      profileName: profileName ?? null,
      finalStatus,
    }));

// Calls onRecords with the stored copy (if any), then again once the fresh feed
// arrives, but only if something changed. onError is called only when there is
// nothing to show. Returns an unsubscribe function.
export function watchTrackerRecords(onRecords, onError) {
  let cancelled = false;
  let freshArrived = false;

  const stored = readSnapshot(CACHE_KEY).then((snapshot) => {
    const records = Array.isArray(snapshot?.records) ? snapshot.records : null;
    if (!records || cancelled || freshArrived) return null;
    onRecords(records);
    return records;
  });

  loadCandidateStatusRecords()
    .then(async (all) => {
      // An empty feed means an upstream problem, not that nobody applied.
      if (!all.length) throw new Error("candidate-status returned no records");
      freshArrived = true;
      const records = toStoredRecords(all);
      const shown = await stored;
      if (!shown || JSON.stringify(shown) !== JSON.stringify(records)) {
        if (!cancelled) onRecords(records);
        void writeSnapshot(CACHE_KEY, { records, savedAt: Date.now() });
      }
    })
    .catch(async (error) => {
      const shown = await stored;
      if (shown) console.warn("Recruitment tracker refresh failed (showing the saved copy):", error);
      else if (!cancelled) onError(error);
    });

  return () => { cancelled = true; };
}
