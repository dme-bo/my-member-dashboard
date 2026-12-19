// src/utils/memberSnapshotClient.js
//
// Loads the member list from the daily snapshot (a few reads) instead of
// reading every users doc (~18,700 reads). See api/_lib/memberSnapshot.js.

import { collection, db, getDocs, query, reviveTimestamps, select, Timestamp, where } from "../firestoreClient";
import { MEMBER_LIST_FIELDS } from "./memberListFields";
import { normalizeMemberRecord } from "./memberFields";

// Kept in step with MEMBER_CHANGE_FIELD in api/_lib/memberSnapshot.js.
const MEMBER_CHANGE_FIELD = "dashboardUpdatedAt";

const toRecord = (id, data) => ({ id, ...normalizeMemberRecord(data) });

// { snapId, builtAt (ms), parts, count }, or null when no snapshot exists yet.
// Throws when the endpoint fails, so the caller can decide what to fall back to.
export async function fetchSnapshotMeta() {
  const res = await fetch("/api/member-snapshot", { cache: "no-store" });
  if (!res.ok) throw new Error(`member-snapshot meta: HTTP ${res.status}`);
  const meta = await res.json();
  return meta?.snapId ? meta : null;
}

async function fetchPart(snapId, index) {
  const res = await fetch(`/api/member-snapshot?snap=${encodeURIComponent(snapId)}&part=${index}`);
  if (!res.ok) throw new Error(`member-snapshot part ${index}: HTTP ${res.status}`);
  const text = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).text();
  return JSON.parse(text);
}

// Every member as of the snapshot, normalized like App.jsx's own fetch.
export async function loadSnapshotRecords(meta) {
  const parts = await Promise.all(Array.from({ length: meta.parts }, (_, index) => fetchPart(meta.snapId, index)));
  return parts.flat().map(({ id, data }) => toRecord(id, reviveTimestamps(data)));
}

// Members edited through the dashboard, or newly signed up, after `builtAtMs`.
// Costs one read per changed member (at least one per query).
export async function loadChangedRecords(builtAtMs) {
  const since = Timestamp.fromDate(new Date(builtAtMs));
  const users = collection(db, "users");
  const [edited, created] = await Promise.all([
    getDocs(query(users, where(MEMBER_CHANGE_FIELD, ">", since), select(...MEMBER_LIST_FIELDS))),
    getDocs(query(users, where("created_time", ">", since), select(...MEMBER_LIST_FIELDS))),
  ]);
  const byId = new Map();
  for (const doc of [...edited.docs, ...created.docs]) byId.set(doc.id, toRecord(doc.id, doc.data()));
  return [...byId.values()];
}

// `base` with `changed` applied (replaced by id, new ones appended).
export function mergeRecords(base, changed) {
  if (!changed.length) return base;
  const byId = new Map(base.map((record) => [record.id, record]));
  for (const record of changed) byId.set(record.id, record);
  return [...byId.values()];
}
