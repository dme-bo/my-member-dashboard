import nodemailer from "nodemailer";
import { buildJoinedMail, buildRatingsMail, loadJoinedData } from "../joinedMails.js";

// Fixed on purpose (no ?to= override): these mails list members' mobile numbers.
const RECIPIENTS = "dme@briskolive.com, members@briskolive.com";

// Weekly cron (vercel.json): sends the ratings mail and the members-joined mail.
export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && req.headers.authorization !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const user = process.env.GMAIL_USER;
    const pass = process.env.GMAIL_APP_PASSWORD;
    if (!user || !pass) {
      return res.status(500).json({ error: "Missing GMAIL_USER or GMAIL_APP_PASSWORD environment variable." });
    }

    const data = await loadJoinedData();
    const today = new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
    const mails = [buildRatingsMail(data, today), buildJoinedMail(data, today)];

    const transporter = nodemailer.createTransport({ service: "gmail", auth: { user, pass } });
    const results = await Promise.allSettled(
      mails.map((mail) => transporter.sendMail({ from: `Brisk Olive <${user}>`, to: RECIPIENTS, ...mail }))
    );
    const failed = results.filter((result) => result.status === "rejected");
    failed.forEach((result) => console.error("send-joined-mails: mail failed:", result.reason));
    return res.status(failed.length ? 500 : 200).json({ ok: !failed.length, sent: results.length - failed.length, failed: failed.length });
  } catch (error) {
    console.error("send-joined-mails error:", error);
    return res.status(500).json({ error: "Failed to send the weekly joined mails." });
  }
}
