import { Timestamp } from "firebase-admin/firestore";
import { getAdminDb } from "../firebaseAdmin.js";
import { buildMemberSnapshot, readSnapshotMeta, readSnapshotPart } from "../memberSnapshot.js";

// /api/member-snapshot              -> current snapshot meta (1 read)
// /api/member-snapshot?snap=ID&part=N -> that part's gzipped JSON (1 read)
// /api/build-member-snapshot        -> rebuild (daily cron; ~18.7k reads)
// See api/_lib/memberSnapshot.js for the design.

// A rebuild re-reads every member, so it is refused while the current snapshot
// is younger than this, whoever calls it (CRON_SECRET is not set on this
// project, so the endpoint itself can't tell the cron from anyone else).
const MIN_REBUILD_INTERVAL_MS = 20 * 60 * 60 * 1000;

// When the meta request finds no snapshot, or one older than this (the daily
// cron failed, e.g. the read quota was used up), it builds one itself, so
// visitors never fall back to reading every member.
const STALE_AFTER_MS = 30 * 60 * 60 * 1000;
const LOCK_PATH = "member_snapshot/lock";
const LOCK_STALE_MS = 3 * 60 * 1000; // a build takes well under a minute
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Build under a lock so concurrent callers start ONE build; the rest wait for
// it. Returns the resulting meta (or the old one / null if the build failed).
async function buildWithLock(db) {
  const lockRef = db.doc(LOCK_PATH);
  const before = await readSnapshotMeta(db);
  let gotLock = false;
  try {
    await lockRef.create({ at: Timestamp.now() });
    gotLock = true;
  } catch {
    const lock = await lockRef.get();
    if (lock.exists && Date.now() - lock.data().at.toMillis() > LOCK_STALE_MS) {
      await lockRef.delete().catch(() => {});
      try {
        await lockRef.create({ at: Timestamp.now() });
        gotLock = true;
      } catch { /* another caller took it */ }
    }
  }

  if (gotLock) {
    try {
      await buildMemberSnapshot(db);
    } finally {
      await lockRef.delete().catch(() => {});
    }
    return readSnapshotMeta(db);
  }

  // Someone else is building: wait (up to ~40s) for the new snapshot.
  for (let i = 0; i < 8; i += 1) {
    await sleep(5000);
    const meta = await readSnapshotMeta(db);
    if (meta && meta.snapId !== before?.snapId) return meta;
  }
  return before;
}

export default async function memberSnapshot(req, res) {
  const db = getAdminDb();
  const isBuild = req.query?.action === "build-member-snapshot";

  try {
    if (isBuild) {
      const cronSecret = process.env.CRON_SECRET;
      const authorized = Boolean(cronSecret) && (req.headers?.authorization || "") === `Bearer ${cronSecret}`;
      if (cronSecret && !authorized) return res.status(401).json({ error: "Unauthorized" });

      const force = authorized && ["1", "true"].includes(String(req.query?.force ?? ""));
      const meta = await readSnapshotMeta(db);
      if (meta && !force && Date.now() - meta.builtAtMs < MIN_REBUILD_INTERVAL_MS) {
        return res.status(200).json({ ok: true, skipped: true, reason: "snapshot is less than 20 hours old", snapId: meta.snapId, builtAt: new Date(meta.builtAtMs).toISOString() });
      }
      const built = await buildWithLock(db);
      return res.status(200).json({ ok: true, snapId: built?.snapId ?? null, builtAt: built ? new Date(built.builtAtMs).toISOString() : null, count: built?.count ?? null });
    }

    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return res.status(405).json({ error: "Method not allowed" });
    }

    const snapId = String(req.query?.snap ?? "");
    const part = Number(req.query?.part);
    if (snapId) {
      if (!/^\d+$/.test(snapId) || !Number.isInteger(part) || part < 0 || part > 99) {
        return res.status(400).json({ error: "Invalid snap/part." });
      }
      const bytes = await readSnapshotPart(db, snapId, part);
      if (!bytes) return res.status(404).json({ error: "Snapshot part not found." });
      res.setHeader("Content-Type", "application/octet-stream");
      // A part never changes once written (a new build gets a new snapId), so
      // the browser may keep it; "private" keeps it out of shared caches.
      res.setHeader("Cache-Control", "private, max-age=604800, immutable");
      res.status(200);
      return res.end ? res.end(bytes) : res.send(bytes);
    }

    let meta = await readSnapshotMeta(db);
    if (!meta || Date.now() - meta.builtAtMs > STALE_AFTER_MS) meta = await buildWithLock(db);
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json(meta ? { snapId: meta.snapId, builtAt: meta.builtAtMs, parts: meta.parts, count: meta.count } : { snapId: null });
  } catch (error) {
    console.error("member-snapshot error:", error);
    return res.status(500).json({ error: String(error?.message || error).slice(0, 200) });
  }
}
