import nodemailer from "nodemailer";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "../firebaseAdmin.js";
import { istDateKey } from "../birthday.js";

// Daily bulk email: "You're registered with the Brisk Olive Member App".
//
// Cron (vercel.json): fires in the 9 AM IST hour. Each run sends until the day's
// cap (APP_INVITE_DAILY_LIMIT, default 1000) is reached or its time budget runs
// out; extra cron fires in the same hour pick up where the last stopped.
//
// Who gets it: every distinct, valid email in `users` (email / email_id / emailId /
// Email / E-mail), EXCEPT anything @briskolive.com, and never the same address twice.
//
// Safe by default:
//   * Nothing is sent unless APP_INVITE_LIVE=true — otherwise it's a dry run that
//     only reports who WOULD be emailed (same as ?dryRun=1).
//   * ?limit=N caps this run at N emails (still within the daily cap).
//   * ?testTo=<email> sends ONE copy to that address and records nothing.
//   * `app_invite_log/{email}` is created (as a claim) BEFORE each send, so
//     overlapping runs or re-runs never email anyone twice. Per-day totals go to
//     `app_invite_runs/{YYYY-MM-DD}`. The `users` collection is never written.

const LOG = "app_invite_log";
const RUNS = "app_invite_runs";
const EMAIL_KEYS = ["email", "email_id", "emailId", "Email", "E-mail"];
const EMAIL_RE = /^[^\s@<>,;"/]+@[^\s@<>,;"/]+\.[A-Za-z]{2,}$/;
const BLOCKED_DOMAIN = "briskolive.com";
const DEFAULT_DAILY_LIMIT = 1000;
const PARALLEL = 5;
// workshop.js maxDuration is 60s; APP_INVITE_TIME_BUDGET_MS can raise it for a local/manual run.
const TIME_BUDGET_MS = Number(process.env.APP_INVITE_TIME_BUDGET_MS) || 45_000;
const MAX_FIXED_LIMIT = 2000; // Google Workspace hard cap per day

const SUBJECT = "You're registered with the Brisk Olive Member App 🎉";
const APP_URL = "https://play.google.com/store/apps/details?id=com.briskolive.memberapp";

const TEXT = `Dear Member,

You are already registered with the Brisk Olive Member App! 🎉
Log in using your registered mobile number and explore exciting opportunities and benefits, including:

  • Projects – Discover new project opportunities.
  • Jobs – Explore job openings and career opportunities.
  • Workshops – Stay updated on workshops and learning sessions.
  • Community Jobs – Connect with opportunities within our community.

Please Note: The Brisk Olive Member App is currently available only on Android devices.
Start exploring today!
Download / Access the App: ${APP_URL}

Regards,
Team Brisk Olive`;

const HTML = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#222;">
<p>Dear Member,</p>
<p>You are already registered with the <b>Brisk Olive Member App</b>! 🎉<br/>
Log in using your registered mobile number and explore exciting opportunities and benefits, including:</p>
<ul>
  <li><b>Projects</b> – Discover new project opportunities.</li>
  <li><b>Jobs</b> – Explore job openings and career opportunities.</li>
  <li><b>Workshops</b> – Stay updated on workshops and learning sessions.</li>
  <li><b>Community Jobs</b> – Connect with opportunities within our community.</li>
</ul>
<p><b>Please Note:</b> The Brisk Olive Member App is currently available only on Android devices.<br/>
Start exploring today!<br/>
<b>Download / Access the App:</b> <a href="${APP_URL}">${APP_URL}</a></p>
<p>Regards,<br/>Team Brisk Olive</p>
</div>`;

let transporter = null;
const getTransporter = () => {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      service: "gmail",
      pool: true,
      maxConnections: PARALLEL,
      maxMessages: 100,
      auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
    });
  }
  return transporter;
};

export function normalizeEmail(value) {
  const email = String(value ?? "").trim().toLowerCase();
  return EMAIL_RE.test(email) ? email : "";
}

export function isBlockedDomain(email) {
  const domain = email.split("@")[1] || "";
  return domain === BLOCKED_DOMAIN || domain.endsWith(`.${BLOCKED_DOMAIN}`);
}

// Firestore doc ids can't contain "/" (rejected by EMAIL_RE anyway); encode to be safe.
const logId = (email) => encodeURIComponent(email);

// Gmail's "you've hit your daily sending limit" — stop the run, try again tomorrow.
const isQuotaError = (error) => /5\.4\.5|sending limit|rate limit|too many/i.test(String(error?.response || error?.message || ""));
// Permanent problem with this one address (bad mailbox/domain) — don't retry it.
const isBadRecipient = (error) => [550, 551, 553].includes(error?.responseCode) && !isQuotaError(error);

function mailFor(to, gmailUser) {
  return {
    from: `Team Brisk Olive <${gmailUser}>`,
    to,
    subject: SUBJECT,
    text: TEXT,
    html: HTML,
    headers: { "List-Unsubscribe": `<mailto:${gmailUser}?subject=Unsubscribe>` },
  };
}

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && (req.headers.authorization || "") !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const gmailUser = process.env.GMAIL_USER;
  if (!gmailUser || !process.env.GMAIL_APP_PASSWORD) {
    return res.status(500).json({ error: "Missing GMAIL_USER or GMAIL_APP_PASSWORD environment variable." });
  }

  const startedAt = Date.now();
  const live = process.env.APP_INVITE_LIVE === "true";
  const dryRun = ["1", "true"].includes(String(req.query?.dryRun ?? "")) || !live;
  const dailyLimit = Math.min(Number(process.env.APP_INVITE_DAILY_LIMIT) || DEFAULT_DAILY_LIMIT, MAX_FIXED_LIMIT);
  const runLimit = Number(req.query?.limit) > 0 ? Math.floor(Number(req.query.limit)) : Infinity;

  try {
    const testTo = String(req.query?.testTo ?? "").trim();
    if (testTo) {
      const email = normalizeEmail(testTo);
      if (!email) return res.status(400).json({ error: "testTo is not a valid email." });
      await getTransporter().sendMail(mailFor(email, gmailUser));
      return res.status(200).json({ ok: true, test: true, to: email });
    }

    // A scheduled run with sending switched off only builds a dry-run list
    // nobody reads, yet it scanned every member. Skip it; a manual ?dryRun=1
    // call still works.
    const fromCron = String(req.headers?.["user-agent"] || "").startsWith("vercel-cron");
    if (!live && fromCron) {
      return res.status(200).json({ ok: true, skipped: true, reason: "APP_INVITE_LIVE is not 'true'; scheduled dry run skipped to save Firestore reads." });
    }

    const db = getAdminDb();
    const today = istDateKey();
    const runRef = db.collection(RUNS).doc(today);

    // Cheap check first: later cron fires stop here once today's cap is used up,
    // without reading the whole users collection.
    const sentToday = (await db.collection(LOG).where("date", "==", today).count().get()).data().count;
    if (sentToday >= dailyLimit) {
      return res.status(200).json({ ok: true, dryRun, sentTodayBefore: sentToday, dailyLimit, sent: 0, stopReason: "daily-limit-reached" });
    }

    // The 3 cron fires each day share ONE scan of `users` + the log: the first
    // run saves today's pending list on app_invite_runs/{today} (capped at the
    // daily limit) and later runs carry on from it. Each send still claims its
    // log doc first, so a stale entry is skipped, never emailed twice.
    const runSnap = await runRef.get();
    const savedQueue = runSnap.exists ? runSnap.data()?.scanQueue : null;

    let queue;
    let scanStats;
    if (Array.isArray(savedQueue)) {
      queue = savedQueue;
      scanStats = { ...(runSnap.data()?.scanStats || {}), reusedScan: true };
    } else {
      const [usersSnap, logSnap] = await Promise.all([
        db.collection("users").select(...EMAIL_KEYS).get(),
        db.collection(LOG).select().get(),
      ]);
      const alreadyLogged = new Set(logSnap.docs.map((d) => d.id));

      const seen = new Set();
      queue = [];
      let blocked = 0;
      let invalid = 0;
      let alreadySent = 0;
      for (const doc of usersSnap.docs) {
        const data = doc.data() || {};
        const raw = EMAIL_KEYS.map((k) => data[k]).find((v) => v !== undefined && v !== null && String(v).trim() !== "");
        if (raw === undefined) continue;
        const email = normalizeEmail(raw);
        if (!email) { invalid += 1; continue; }
        if (seen.has(email)) continue;
        seen.add(email);
        if (isBlockedDomain(email)) { blocked += 1; continue; }
        if (alreadyLogged.has(logId(email))) { alreadySent += 1; continue; }
        queue.push({ email, userId: doc.id });
      }
      scanStats = { users: usersSnap.size, uniqueEmails: seen.size, blockedDomain: blocked, invalid, alreadySent, pendingAtScan: queue.length };
      queue = queue.slice(0, dailyLimit);
      await runRef
        .set({ date: today, scanQueue: queue, scanStats, scannedAt: FieldValue.serverTimestamp() }, { merge: true })
        .catch((e) => console.error("app-invite scan save failed:", e));
    }

    const quotaLeft = Math.max(0, dailyLimit - sentToday);
    const batch = queue.slice(0, Math.min(quotaLeft, runLimit));
    const stats = { ...scanStats, pending: queue.length, sentTodayBefore: sentToday, dailyLimit };

    if (dryRun) {
      return res.status(200).json({ ok: true, dryRun: true, live, ...stats, wouldSend: batch.length, sample: batch.slice(0, 10).map((r) => r.email) });
    }

    let sent = 0;
    let failed = 0;
    let skipped = 0;
    let stopReason = "";
    const errors = [];
    const released = []; // transient failures: kept for the next run
    let next = 0;

    const sendOne = async ({ email, userId }) => {
      const ref = db.collection(LOG).doc(logId(email));
      try {
        // Claim first: fails if another run already has/had this address.
        await ref.create({ email, userId, date: today, status: "sending", claimedAt: FieldValue.serverTimestamp() });
      } catch {
        skipped += 1;
        return;
      }
      try {
        await getTransporter().sendMail(mailFor(email, gmailUser));
        await ref.update({ status: "sent", sentAt: FieldValue.serverTimestamp() });
        sent += 1;
      } catch (error) {
        const message = String(error?.response || error?.message || error).slice(0, 300);
        if (isBadRecipient(error)) {
          await ref.update({ status: "failed", error: message }).catch(() => {});
        } else {
          // Transient/quota: release the claim so a later run retries this address.
          await ref.delete().catch(() => {});
          released.push({ email, userId });
          if (isQuotaError(error)) stopReason = "gmail-quota";
        }
        failed += 1;
        if (errors.length < 20) errors.push({ email, error: message });
      }
    };

    const worker = async () => {
      while (next < batch.length && !stopReason) {
        if (Date.now() - startedAt > TIME_BUDGET_MS) { stopReason = "time-budget"; break; }
        await sendOne(batch[next++]);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));

    // What is still to send today, for the next cron fire (see scanQueue above).
    const scanQueue = [...released, ...batch.slice(next), ...queue.slice(batch.length)].slice(0, dailyLimit);
    await runRef.set(
      { date: today, scanQueue, sent: FieldValue.increment(sent), failed: FieldValue.increment(failed), runs: FieldValue.increment(1), lastRunAt: FieldValue.serverTimestamp() },
      { merge: true }
    ).catch((e) => console.error("app-invite run log failed:", e));

    return res.status(200).json({ ok: true, ...stats, attempted: next, sent, failed, skipped, remaining: queue.length - sent - skipped, stopReason: stopReason || null, errors, ms: Date.now() - startedAt });
  } catch (error) {
    console.error("send-app-invite error:", error);
    return res.status(500).json({ error: "Failed to send app invite emails." });
  }
}
