// Stamps users/{uid}.dashboardUpdatedAt whenever a member's dashboard-visible
// data changes — from the member app, a script, the Firebase console, anywhere.
//
// Why: the dashboard loads a daily member snapshot and then only the members
// whose dashboardUpdatedAt is newer than it (see
// my-react-app/api/_lib/memberSnapshot.js). The dashboard's own writes already
// set that stamp; this trigger makes every other write set it too, so changes
// show on the next page load instead of after the next daily rebuild.
//
// Not stamped:
//   * writes that change no field the dashboard reads (e.g. app login tokens),
//     so routine app activity doesn't make every visit re-read those members;
//   * writes that already set the stamp themselves (dashboard writes, and this
//     function's own update — which is what stops it looping).
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { setGlobalOptions } from "firebase-functions/v2";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { WATCHED_FIELDS } from "./watchedFields.js";

initializeApp();
// Must match the Firestore database's location (set at deploy, see README).
setGlobalOptions({ region: process.env.FUNCTION_REGION || "asia-south1", maxInstances: 10 });

const STAMP = "dashboardUpdatedAt";

// Firestore value equality (Timestamps/GeoPoints/refs have isEqual; maps and
// arrays compare by content).
function same(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return a == b;
  if (typeof a.isEqual === "function") return typeof b.isEqual === "function" && a.isEqual(b);
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  if (typeof a === "object" && typeof b === "object") {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) if (!same(a[k], b[k])) return false;
    return true;
  }
  return false;
}

export const stampMemberChange = onDocumentWritten("users/{uid}", async (event) => {
  const after = event.data?.after;
  if (!after?.exists) return; // deleted: the next daily rebuild drops it
  const before = event.data.before;
  const a = after.data() || {};
  const b = before?.exists ? before.data() || {} : {};

  if (!same(a[STAMP], b[STAMP])) return; // this write already stamped (dashboard or us)
  if (!WATCHED_FIELDS.some((field) => !same(a[field], b[field]))) return;

  await getFirestore().doc(after.ref.path).update({ [STAMP]: FieldValue.serverTimestamp() });
});
