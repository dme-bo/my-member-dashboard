// Daily member snapshot: cuts the dashboard's Firestore reads from ~18,700
// per visit (one read per member) to a handful.
//
// How it works
//   1. Once a day (cron, see vercel.json) buildMemberSnapshot() reads every
//      `users` doc ONCE, with only the fields the dashboard uses, and stores
//      them gzipped across a few `member_snapshot_parts` docs (each < 1 MiB).
//      `member_snapshot/meta` says which parts make up the current snapshot.
//   2. A browser (or the daily report) loads those parts (1 read each) and then
//      asks only for members that changed AFTER the snapshot was built:
//        * `dashboardUpdatedAt > builtAt`: stamped on every users-doc write made
//          through the dashboard (api/_lib/firestoreHandler.js) and by the
//          server jobs that edit members (partnerActivity.js);
//        * `created_time > builtAt`: new sign-ups from the member app (the app
//          stores created_time as a Firestore Timestamp).
//      Each of those queries costs 1 read per changed member (min. 1).
//   Profile edits made in the member app itself to members who signed up
//   before the snapshot are picked up by the next daily rebuild.

import { Buffer } from "node:buffer";
import { gzipSync, gunzipSync } from "node:zlib";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { marshalForClient, unmarshalFromClient } from "./firestoreMarshal.js";
import { MEMBER_LIST_FIELDS } from "../../src/utils/memberListFields.js";

export const META_PATH = "member_snapshot/meta";
const PARTS_COLLECTION = "member_snapshot_parts";
// Firestore docs max out at 1 MiB; keep each gzipped part well under that.
const MAX_PART_BYTES = 900_000;

// Stamped on users docs written by the dashboard, so they show up in the delta.
export const MEMBER_CHANGE_FIELD = "dashboardUpdatedAt";
export const memberChangeStamp = () => ({ [MEMBER_CHANGE_FIELD]: FieldValue.serverTimestamp() });

// Fields only the daily/weekly report needs (entry-date and name variants).
const REPORT_FIELDS = [
  "registration_date", "Entry Date", "Registration Date", "created_at",
  "Created Time", "CreatedAt", "Created At",
];
export const SNAPSHOT_FIELDS = [...new Set([...MEMBER_LIST_FIELDS, ...REPORT_FIELDS, MEMBER_CHANGE_FIELD])];

export const isUsersDocPath = (path) => typeof path === "string" && /^users\/[^/]+$/.test(path);

// gzip `records` into parts that each stay under MAX_PART_BYTES.
function packParts(records) {
  const parts = [];
  let start = 0;
  let size = 4000;
  while (start < records.length) {
    const slice = records.slice(start, start + size);
    const gz = gzipSync(JSON.stringify(slice), { level: 9 });
    if (gz.length > MAX_PART_BYTES && slice.length > 1) {
      size = Math.max(1, Math.floor(size / 2));
      continue;
    }
    parts.push(gz);
    start += slice.length;
  }
  return parts;
}

// One full read of `users` (~18.7k reads), then a few small writes.
export async function buildMemberSnapshot(db) {
  // Taken BEFORE the scan: anything changed during it is re-fetched by the delta.
  const builtAt = Timestamp.now();
  const snap = await db.collection("users").select(...SNAPSHOT_FIELDS).get();
  const records = snap.docs.map((doc) => ({ id: doc.id, data: marshalForClient(doc.data()) }));
  const parts = packParts(records);
  const snapId = String(builtAt.toMillis());

  // Parts first, meta last: readers never see a meta pointing at missing parts.
  const batch = db.batch();
  parts.forEach((bytes, index) => {
    batch.set(db.collection(PARTS_COLLECTION).doc(`${snapId}_${index}`), { snapId, index, bytes });
  });
  await batch.commit();

  const metaRef = db.doc(META_PATH);
  const previous = await metaRef.get();
  await metaRef.set({
    snapId,
    builtAt,
    parts: parts.length,
    count: records.length,
    bytes: parts.reduce((sum, part) => sum + part.length, 0),
  });

  // Drop the previous snapshot's parts.
  const old = previous.exists ? previous.data() : null;
  if (old?.snapId && old.snapId !== snapId) {
    const cleanup = db.batch();
    for (let i = 0; i < (old.parts || 0); i += 1) cleanup.delete(db.collection(PARTS_COLLECTION).doc(`${old.snapId}_${i}`));
    await cleanup.commit().catch((error) => console.error("member snapshot cleanup failed:", error));
  }

  return { snapId, builtAt: builtAt.toDate().toISOString(), parts: parts.length, count: records.length };
}

// { snapId, builtAtMs, parts, count } or null when no snapshot exists yet.
export async function readSnapshotMeta(db) {
  const meta = await db.doc(META_PATH).get();
  if (!meta.exists) return null;
  const data = meta.data();
  return { snapId: data.snapId, builtAtMs: data.builtAt.toMillis(), parts: data.parts, count: data.count };
}

// The gzipped JSON of one part (an array of { id, data } with marshalled values).
export async function readSnapshotPart(db, snapId, index) {
  const doc = await db.collection(PARTS_COLLECTION).doc(`${snapId}_${index}`).get();
  if (!doc.exists) return null;
  return Buffer.from(doc.data().bytes);
}

// Members changed or created after `builtAtMs` (current doc state).
export async function loadMemberDelta(db, builtAtMs, fields = SNAPSHOT_FIELDS) {
  const since = Timestamp.fromMillis(builtAtMs);
  const users = db.collection("users");
  const [edited, created] = await Promise.all([
    users.where(MEMBER_CHANGE_FIELD, ">", since).select(...fields).get(),
    users.where("created_time", ">", since).select(...fields).get(),
  ]);
  const byId = new Map();
  for (const doc of [...edited.docs, ...created.docs]) byId.set(doc.id, doc.data());
  return byId;
}

// Every member (snapshot + changes since), as Map(id -> data with real
// Timestamps), for server jobs. Returns null when there is no usable snapshot,
// so the caller can fall back to its own full scan.
export async function loadAllMembersFromSnapshot(db, { maxAgeMs = 36 * 60 * 60 * 1000 } = {}) {
  const meta = await readSnapshotMeta(db);
  if (!meta || Date.now() - meta.builtAtMs > maxAgeMs) return null;

  const members = new Map();
  const parts = await Promise.all(
    Array.from({ length: meta.parts }, (_, index) => readSnapshotPart(db, meta.snapId, index))
  );
  if (parts.some((part) => !part)) return null;
  for (const part of parts) {
    for (const { id, data } of JSON.parse(gunzipSync(part).toString("utf8"))) {
      members.set(id, unmarshalFromClient(data, db));
    }
  }
  const delta = await loadMemberDelta(db, meta.builtAtMs);
  for (const [id, data] of delta) members.set(id, data);
  return { members, meta, changed: delta.size };
}

