import { getAdminDb } from "../firebaseAdmin.js";
import { RUNS_COLLECTION, istDateKey, runJobSearch } from "../jobSearch.js";

// Nightly AI job search (see jobSearch.js).
//
//   GET  — Vercel cron, 9–10 PM IST (needs `Authorization: Bearer <CRON_SECRET>` when CRON_SECRET is set).
//   POST — "Fetch jobs now" button on the Community Job Review page.
//   ?dryRun=1 — search and return the results without saving.
//
// A run already in progress (started in the last 10 minutes) is never started twice.

const RUNNING_GUARD_MS = 10 * 60 * 1000;

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const cronSecret = process.env.CRON_SECRET;
  if (req.method === "GET" && cronSecret && (req.headers.authorization || "") !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (!process.env.GEMINI_API_KEY) return res.status(500).json({ error: "Missing GEMINI_API_KEY environment variable." });
  if (!process.env.TAVILY_API_KEY) return res.status(500).json({ error: "Missing TAVILY_API_KEY environment variable." });

  const dryRun = ["1", "true"].includes(String(req.query?.dryRun ?? ""));
  try {
    const db = getAdminDb();
    if (!dryRun) {
      const run = await db.collection(RUNS_COLLECTION).doc(istDateKey()).get();
      const startedAt = Date.parse(run.get("startedAt") || "");
      if (run.exists && run.get("status") === "running" && Date.now() - startedAt < RUNNING_GUARD_MS) {
        return res.status(409).json({ error: "A job search is already running. Please wait a few minutes." });
      }
    }
    const result = await runJobSearch(db, { dryRun, trigger: req.method === "GET" ? "cron" : "manual" });
    return res.status(200).json({ ok: true, ...result });
  } catch (error) {
    console.error("fetch-community-jobs error:", error);
    return res.status(500).json({ error: "Job search failed.", details: String(error?.message || error) });
  }
}
