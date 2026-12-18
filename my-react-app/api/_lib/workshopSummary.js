// Workshop summary email to the team, sent once a workshop is completed:
// attendance, trainee feedback (from the member app), trainer feedback, and the
// workshop document (the "Training PPT" upload) / workshop video links, both
// taken from the workshop's Documents tab (session.documents).
//
// Sent automatically by /api/send-workshop-reminders the morning after the
// workshop date (10 AM IST daily run) once it is marked completed — by then the
// trainer feedback and the first trainee feedback are usually in. It can also be
// (re)sent by hand from the workshop's Reminders tab (/api/send-workshop-summary).
//
// Recipients: WORKSHOP_SUMMARY_TO / WORKSHOP_SUMMARY_CC (comma separated) override
// the defaults below. Recorded on the session as `emailLog.teamSummary` { sentAt, to, cc }.
import { escapeHtml } from "./emailTemplate.js";
import {
  SESSIONS,
  displayDate,
  displayTime,
  getTransporter,
  istDateKey,
  loadTrainees,
} from "./workshopEmails.js";

const DEFAULT_TO = "management@briskolive.com";
const DEFAULT_CC = "operations.head@briskolive.com,staffing.manager@briskolive.com,members@briskolive.com";
const DASHBOARD_WORKSHOPS_URL = `${String(process.env.DASHBOARD_URL || "https://my-member-dashboard.vercel.app").replace(/\/+$/, "")}/training`;
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const RATINGS = [
  ["overall_rating", "Overall"],
  ["topic_relevance", "Topic relevance"],
  ["topic_clarity", "Topic clarity"],
  ["session_engagement", "Engagement"],
];
const MAX_COMMENTS = 15;

const emailList = (value) =>
  String(value || "")
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);

export const summaryRecipients = () => ({
  to: emailList(process.env.WORKSHOP_SUMMARY_TO || DEFAULT_TO),
  cc: emailList(process.env.WORKSHOP_SUMMARY_CC ?? DEFAULT_CC),
});

const clean = (v) => {
  const s = String(v ?? "").trim();
  return s && s !== "-" ? s : "";
};
const avg = (nums) => (nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null);
const fmt = (n) => (n === null ? "-" : `${Number.isInteger(n) ? n : n.toFixed(1)}/5`);

// Trainee feedback submitted in the member app: workshopsmaster/{workshopId}/feedback.
async function loadTraineeFeedback(db, session) {
  if (!session.workshopId) return null;
  const snap = await db.collection("workshopsmaster").doc(session.workshopId).collection("feedback").get();
  const items = snap.docs.map((d) => {
    const data = d.data() || {};
    const refPath = data.user_doc_ref?.path || "";
    return { userId: refPath ? refPath.split("/").pop() : d.id, ...data };
  });

  const averages = RATINGS.map(([key, label]) => [label, avg(items.map((i) => Number(i[key])).filter((n) => Number.isFinite(n) && n > 0))]);
  const durations = new Map();
  items.forEach((i) => {
    const answer = clean(i.duration_appropriate);
    if (answer) durations.set(answer, (durations.get(answer) || 0) + 1);
  });

  const withComments = items.filter((i) => clean(i.comments)).slice(0, MAX_COMMENTS);
  const names = new Map();
  if (withComments.length) {
    const snaps = await db.getAll(...withComments.map((i) => db.collection("users").doc(i.userId)));
    snaps.forEach((s, idx) => {
      const u = s.exists ? s.data() : {};
      names.set(withComments[idx].userId, clean(u.display_name) || clean([u.first_name, u.last_name].filter(Boolean).join(" ")) || "A trainee");
    });
  }
  const comments = withComments.map((i) => `${names.get(i.userId) || "A trainee"}: ${clean(i.comments)}`);
  return { count: items.length, averages, durations: [...durations.entries()].sort((a, b) => b[1] - a[1]), comments, moreComments: items.filter((i) => clean(i.comments)).length - comments.length };
}

// "yesterday on 12 May 2026" / "today, 12 May 2026" / "on 12 May 2026", relative to when it is sent.
function whenPhrase(date, now) {
  const today = istDateKey(now);
  const yesterday = istDateKey(now - 86400000);
  if (date === yesterday) return `yesterday on ${displayDate(date)}`;
  if (date === today) return `today, ${displayDate(date)}`;
  return `on ${displayDate(date)}`;
}

export async function buildTeamSummary(db, session, now = Date.now()) {
  const [trainees, traineeFeedback] = await Promise.all([loadTrainees(db, session), loadTraineeFeedback(db, session)]);
  const registered = trainees.length;
  const present = trainees.filter((t) => t.present).length;
  const pct = registered ? Math.round((present / registered) * 100) : 0;
  const month = MONTH_NAMES[Number(String(session.date).slice(5, 7)) - 1] || "";
  const time = displayTime(session.time);
  const topic = clean(session.topic);
  const trainer = clean(session.trainer);
  const tf = session.trainerFeedback || {};
  const uploaded = (type) => (session.documents || []).filter((d) => d.type === type && /^https?:\/\//i.test(d.link || ""));
  const docs = uploaded("Training PPT");
  const videos = uploaded("Training Video");
  const linkRows = (items, label) =>
    items.length
      ? items.map((d, i) => ({ label: items.length > 1 ? `${label} ${i + 1}` : label, value: d.link, href: d.link }))
      : [{ label, value: "Not uploaded yet" }];
  const lines = [
    "Dear All,",
    `I am pleased to inform you that the members workshop for the month of ${month} was successfully conducted ${whenPhrase(session.date, now)}${time ? ` at ${time}` : ""}. The workshop went well, and participants were actively engaged throughout.`,
    ...(topic ? [{ label: "Topic", value: topic }] : []),
    ...(trainer ? [{ label: "Trainer", value: trainer }] : []),

    { heading: "Total Attendance" },
    { label: "Present", value: `${present} of ${registered} registered (${pct}%)` },
    { label: "Absent / not marked", value: String(registered - present) },

    { heading: "Trainee Feedback" },
    "A feedback form has been shared with all attendees to gather their insights and suggestions.",
  ];

  if (!traineeFeedback) {
    lines.push("This workshop is not linked to the member app, so no trainee feedback is collected there.");
  } else if (!traineeFeedback.count) {
    lines.push("No trainee feedback has been received yet.");
  } else {
    lines.push({ label: "Responses received", value: `${traineeFeedback.count} of ${present} present` });
    traineeFeedback.averages.forEach(([label, value]) => lines.push({ label: `${label} (average)`, value: fmt(value) }));
    if (traineeFeedback.durations.length) {
      lines.push({ label: "Session length", value: traineeFeedback.durations.map(([a, n]) => `${a} (${n})`).join(", ") });
    }
    if (traineeFeedback.comments.length) {
      lines.push(`Comments:\n${traineeFeedback.comments.map((c) => `• ${c}`).join("\n")}${traineeFeedback.moreComments > 0 ? `\n…and ${traineeFeedback.moreComments} more in the dashboard.` : ""}`);
    }
  }

  lines.push({ heading: "Trainer Feedback" });
  const tfRows = [
    ["Rating", Number(tf.rating) > 0 ? `${tf.rating}/5` : ""],
    ["Session summary", clean(tf.summary)],
    ["What went well", clean(tf.wentWell)],
    ["What to improve", clean(tf.improvements)],
    ["Future notes", clean(tf.futureNotes)],
  ].filter(([, v]) => v);
  if (tfRows.length) tfRows.forEach(([label, value]) => lines.push({ label, value }));
  else lines.push("Trainer feedback has not been submitted yet.");

  lines.push(
    { heading: "Links" },
    "Additionally, you can track the workshop progress and updates here:",
    ...linkRows(docs, "Workshop Document"),
    ...linkRows(videos, "Workshop Video Link"),
    { label: "Workshop Dashboard", value: DASHBOARD_WORKSHOPS_URL, href: DASHBOARD_WORKSHOPS_URL },
    "We will review the feedback received and incorporate improvements in upcoming sessions."
  );

  const subject = `Members Workshop Update – ${topic || "Workshop"} (${displayDate(session.date)})`;
  return { subject, lines, stats: { registered, present, traineeFeedback: traineeFeedback?.count || 0, trainerFeedback: tfRows.length > 0 } };
}

const safeHref = (href) => (/^https?:\/\//i.test(String(href || "")) ? href : "");

export function renderSummaryEmail({ subject, lines }) {
  const all = [...lines, "Best Regards,\nBrisk Olive Team"];
  const text = all
    .map((l) => (typeof l === "string" ? l : l.heading ? `\n${l.heading.toUpperCase()}` : `${l.label}: ${l.value}`))
    .join("\n\n");
  const body = all
    .map((l) => {
      if (typeof l === "string") {
        const html = escapeHtml(l)
          .replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}" style="color:#1976d2;word-break:break-all;">${url}</a>`)
          .replace(/\n/g, "<br/>");
        return `<p style="margin:0 0 14px;">${html}</p>`;
      }
      if (l.heading) {
        return `<h3 style="margin:22px 0 10px;padding-bottom:6px;border-bottom:1px solid #e5e7eb;font-size:15px;color:#5f6f14;">${escapeHtml(l.heading)}</h3>`;
      }
      const href = safeHref(l.href);
      const value = href
        ? `<a href="${escapeHtml(href)}" style="color:#1976d2;word-break:break-all;">${escapeHtml(l.value)}</a>`
        : escapeHtml(l.value).replace(/\n/g, "<br/>");
      return `<p style="margin:0 0 6px;"><b>${escapeHtml(l.label)}:</b> ${value}</p>`;
    })
    .join("");
  const html = `
<div style="background:#f3f4f6;padding:28px 16px;font-family:'Segoe UI',Arial,sans-serif;">
  <table style="max-width:860px;width:100%;margin:0 auto;background:#ffffff;border-radius:12px;border-collapse:collapse;">
    <tr><td style="background:#5f6f14;padding:20px 26px;border-radius:12px 12px 0 0;color:#ffffff;font-size:18px;font-weight:600;">${escapeHtml(subject)}</td></tr>
    <tr><td style="padding:22px 26px;color:#111827;font-size:14px;line-height:1.6;">${body}</td></tr>
  </table>
</div>`;
  return { subject, text, html };
}

// Builds and sends the summary, and records it on the session.
export async function sendTeamSummary(db, session, { dryRun = false, now = Date.now() } = {}) {
  const summary = await buildTeamSummary(db, session, now);
  const message = renderSummaryEmail(summary);
  const { to, cc } = summaryRecipients();
  if (dryRun) return { kind: "teamSummary", sessionId: session.id, dryRun: true, to, cc, subject: message.subject, text: message.text, stats: summary.stats };

  await getTransporter().sendMail({
    from: `Brisk Olive <${process.env.GMAIL_USER}>`,
    to: to.join(", "),
    ...(cc.length ? { cc: cc.join(", ") } : {}),
    subject: message.subject,
    text: message.text,
    html: message.html,
  });
  const sentAt = new Date().toISOString();
  await db.collection(SESSIONS).doc(session.id).update({
    "emailLog.teamSummary.sentAt": sentAt,
    "emailLog.teamSummary.to": to,
    "emailLog.teamSummary.cc": cc,
  });
  return { kind: "teamSummary", sessionId: session.id, sent: 1, to, cc, sentAt, stats: summary.stats };
}
