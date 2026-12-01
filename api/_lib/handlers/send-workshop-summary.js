import { getAdminDb } from "../firebaseAdmin.js";
import { SESSIONS, gmailConfigured } from "../workshopEmails.js";
import { sendTeamSummary } from "../workshopSummary.js";

// Manual "Send workshop summary to team" from a completed workshop's Reminders
// tab. Always sends (also when it was sent automatically before), to the fixed
// team address(es) only — see workshopSummary.js.
//
// POST { sessionId, dryRun? }   dryRun returns the subject and text without sending.

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const { sessionId, dryRun } = req.body || {};
  if (!sessionId || typeof sessionId !== "string") return res.status(400).json({ error: "Missing sessionId." });
  if (!dryRun && !gmailConfigured()) return res.status(500).json({ error: "Missing GMAIL_USER or GMAIL_APP_PASSWORD environment variable." });

  try {
    const db = getAdminDb();
    const snap = await db.collection(SESSIONS).doc(sessionId).get();
    if (!snap.exists) return res.status(404).json({ error: "Workshop not found." });
    const session = { id: snap.id, ...snap.data() };
    if (session.completed !== true) return res.status(400).json({ error: "Mark the workshop as completed before sending the summary." });

    const result = await sendTeamSummary(db, session, { dryRun: Boolean(dryRun) });
    return res.status(200).json({ ok: true, ...result });
  } catch (error) {
    console.error("send-workshop-summary error:", error);
    return res.status(500).json({ error: "Failed to send the workshop summary." });
  }
}
