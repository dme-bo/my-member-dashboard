// The two weekly consolidated mails, from the same two feeds:
//   1. Work-related ratings  2. Members joined (every member listed)
// Projects come from the project portal, recruitment from the recruitment tracker.
// The portal feed also carries Aadhaar/PAN: only the fields below are ever read.
import * as XLSX from "xlsx";
import { escapeHtml } from "./emailTemplate.js";

const PORTAL_URL = "https://briskolive-project-portal.vercel.app/api/clients-joined";
const TRACKER_URL = "http://3.110.162.1:3001/api/external/candidate-status"; // takes ~40s
const DASHBOARD_URL = "https://my-member-dashboard.vercel.app";
const BLUE = "#1976d2";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
// Same format for both sources: the last 10 digits (one stores +91, the other doesn't).
const mobileOf = (value) => {
  const digits = clean(value).replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : clean(value);
};
const starsOf = (value) => (Number(value) > 0 ? Number(value) : null);

async function fetchJson(url, apiKey, label) {
  if (!apiKey) throw new Error(`Missing API key for the ${label}.`);
  const response = await fetch(url, { headers: { "x-api-key": apiKey }, signal: AbortSignal.timeout(100_000) });
  if (!response.ok) throw new Error(`The ${label} answered ${response.status}.`);
  return response.json();
}

// Throws if either feed fails or is empty, so a half-filled mail is never sent.
export async function loadJoinedData() {
  const [portal, tracker] = await Promise.all([
    fetchJson(PORTAL_URL, process.env.CLIENTS_JOINED_API_KEY, "project portal"),
    fetchJson(TRACKER_URL, process.env.CANDIDATE_STATUS_API_KEY, "recruitment tracker"),
  ]);

  const projects = (portal?.clients || []).flatMap((client) =>
    (client.users || []).filter((user) => clean(user.project)).map((user) => ({
      id: clean(user.userId) || mobileOf(user.mobile),
      name: clean(user.name),
      mobile: mobileOf(user.mobile),
      project: clean(user.project),
      client: clean(client.client),
      joinedOn: clean(user.joinedOn).slice(0, 10),
      stars: starsOf(user.rating?.stars ?? user.rating),
      blacklisted: user.rating?.blacklisted === true,
      remark: clean(user.rating?.feedback),
      ratedOn: clean(user.rating?.ratedOn).slice(0, 10),
    }))
  );

  const candidates = Array.isArray(tracker) ? tracker : tracker?.candidates || tracker?.data || [];
  const recruitment = candidates
    .filter((candidate) => /^(joined|left)$/i.test(clean(candidate.finalStatus)))
    .map((candidate) => ({
      name: clean(candidate.candidateName),
      mobile: mobileOf(candidate.mobileNumber),
      role: clean(candidate.profileName),
      client: clean(candidate.clientName),
      status: clean(candidate.finalStatus),
      stars: starsOf(candidate.rating),
      blacklisted: candidate.blacklisted === true,
      remark: clean(candidate.ratingRemarks || candidate.blacklistReason),
    }));

  if (!projects.length || !recruitment.length) throw new Error("A source returned no joined members.");
  return { projects, recruitment };
}

const formatDay = (iso) => {
  const date = new Date(`${iso}T00:00:00Z`);
  return !iso || Number.isNaN(date.getTime())
    ? "-"
    : date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
};
const count = (n) => n.toLocaleString("en-IN");
const average = (list) => (list.length ? (list.reduce((sum, n) => sum + n, 0) / list.length).toFixed(1) : "-");
const byName = (a, b) => a.name.localeCompare(b.name);

const starCell = ({ stars, blacklisted }) => ({
  html: blacklisted
    ? '<b style="color:#dc2626">Blacklisted</b>'
    : `<b style="color:${stars <= 2 ? "#dc2626" : "#b45309"}">${stars} ★</b>`,
});

// Deliberately compact HTML (optional closing tags left out, styling on the
// table only): Gmail cuts off mails over ~102 KB and this lists every member.
const table = (headers, rows) =>
  `<table border="1" bordercolor="#e5e7eb" cellpadding="6" width="100%" style="border-collapse:collapse;font-size:13px;color:#111827">` +
  `<tr align="left" bgcolor="#e3f0fc">${headers.map((h) => `<th>${escapeHtml(h)}`).join("")}` +
  rows.map((row) => `<tr>${row.map((cell) => `<td>${cell?.html ?? escapeHtml(cell || "-")}`).join("")}`).join("\n") +
  `</table>`;

const stats = (items) =>
  `<table width="100%" bgcolor="#f8fafc" cellpadding="12" style="border-collapse:collapse"><tr>${items
    .map(([value, label]) => `<td align="center" style="font-size:12px;color:#4b5563"><b style="font-size:22px;color:${BLUE}">${value}</b><br>${escapeHtml(label)}</td>`)
    .join("")}</tr></table>`;

const note = (text) => `<div style="font-size:12px;color:#4b5563;margin:3px 0 10px">${escapeHtml(text)}</div>`;
const section = (title, subtitle, body) =>
  `<div style="margin-top:26px"><div style="font-size:17px;font-weight:700;color:#111827">${escapeHtml(title)}</div>${note(subtitle)}${body}</div>`;

const page = (title, today, body) => `
<div style="background:#f3f4f6;padding:24px 12px;font-family:'Segoe UI',Arial,sans-serif">
<table style="max-width:820px;width:100%;margin:0 auto;background:#fff;border-collapse:collapse">
<tr><td style="background:${BLUE};padding:22px 26px;color:#fff"><div style="font-size:12px">Brisk Olive</div><div style="font-size:22px;font-weight:700;margin-top:4px">${escapeHtml(title)}</div><div style="font-size:13px;margin-top:4px">As on ${today}</div></td></tr>
<tr><td style="padding:20px 26px 26px">${body}
<div style="margin-top:26px;font-size:13px;color:#374151">Dashboard: <a href="${DASHBOARD_URL}" style="color:${BLUE}">${DASHBOARD_URL}</a><br><br>Regards,<br>Members Team</div></td></tr>
</table></div>`;

export function buildRatingsMail({ projects, recruitment }, today) {
  const rated = (list) =>
    list
      .filter((m) => m.stars || m.blacklisted)
      .sort((a, b) => b.blacklisted - a.blacklisted || a.stars - b.stars || byName(a, b));
  const fromProjects = rated(projects);
  const fromRecruitment = rated(recruitment);
  const starsIn = (list) => list.filter((m) => m.stars && !m.blacklisted).map((m) => m.stars);
  const projectStars = starsIn(fromProjects);
  const recruitmentStars = starsIn(fromRecruitment);
  const tally = (list, n) => String(list.filter((stars) => Math.round(stars) === n).length);
  const blacklistedIn = (list) => String(list.filter((m) => m.blacklisted).length);

  const html = page("Work-Related Ratings", today,
    stats([
      [fromProjects.length + fromRecruitment.length, "Members rated"],
      [`${average([...projectStars, ...recruitmentStars])} ★`, "Average rating"],
      [`${fromProjects.length} of ${count(projects.length)}`, "Project joiners rated"],
      [`${fromRecruitment.length} of ${count(recruitment.length)}`, "Recruitment joiners rated"],
    ]) +
    section("Rating summary", "Number of members at each rating, out of 5",
      table(["Rating", "Project", "Recruitment"], [
        ...[5, 4, 3, 2, 1].map((n) => [starCell({ stars: n }), tally(projectStars, n), tally(recruitmentStars, n)]),
        [starCell({ blacklisted: true }), blacklistedIn(fromProjects), blacklistedIn(fromRecruitment)],
      ])) +
    section("Projects", `${fromProjects.length} rated, average ${average(projectStars)}. Lowest rating first.`,
      table(["Name", "Mobile", "Project", "Client", "Rating", "Feedback", "Rated on"],
        fromProjects.map((m) => [m.name, m.mobile, m.project, m.client, starCell(m), m.remark, formatDay(m.ratedOn)]))) +
    section("Recruitment", `${fromRecruitment.length} rated, average ${average(recruitmentStars)}. Lowest rating first.`,
      table(["Name", "Mobile", "Role", "Client", "Status", "Rating", "Remarks"],
        fromRecruitment.map((m) => [m.name, m.mobile, m.role, m.client, m.status, starCell(m), m.remark])))
  );
  return {
    subject: `Weekly Work-Related Ratings: Projects and Recruitment (${today})`,
    text: `Work-related ratings as on ${today}: ${fromProjects.length} project and ${fromRecruitment.length} recruitment members rated. Open this mail in HTML to see the full list.`,
    html,
  };
}

export function buildJoinedMail({ projects, recruitment }, today) {
  const groups = new Map();
  projects.forEach((m) => {
    const key = `${m.client}|${m.project}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  });
  // Smallest project first, so the very long lists sit at the end of the mail.
  const projectLists = [...groups.values()].sort((a, b) => a.length - b.length);
  const placed = [...recruitment].sort((a, b) => a.client.toLowerCase().localeCompare(b.client.toLowerCase()) || byName(a, b));
  const left = placed.filter((m) => /^left$/i.test(m.status)).length;
  const people = new Set(projects.map((m) => m.id)).size;

  const projectHtml = projectLists.map((members) => {
    const { project, client } = members[0];
    const dates = new Set(members.map((m) => m.joinedOn));
    const sameDate = dates.size === 1; // then it is stated once instead of on every row
    const joined = !sameDate ? "" : members[0].joinedOn ? `, all recorded on ${formatDay(members[0].joinedOn)}` : ", no date recorded";
    return `<div style="margin-top:20px;font-size:14px;font-weight:700;color:#111827">${escapeHtml(project)}</div>` +
      note(`Client: ${client}. ${count(members.length)} joined${joined}.`) +
      table(sameDate ? ["Name", "Mobile"] : ["Name", "Mobile", "Joined on"],
        [...members].sort(byName).map((m) => (sameDate ? [m.name, m.mobile] : [m.name, m.mobile, formatDay(m.joinedOn)])));
  }).join("");

  const html = page("Members Joined: Projects and Recruitment", today,
    stats([
      [count(projects.length), "Joined in projects"],
      [projectLists.length, "Projects"],
      [placed.length - left, "Joined via recruitment"],
      [left, "Joined, then left"],
    ]) +
    section("Recruitment", "The recruitment tracker does not provide joining dates.",
      table(["Name", "Mobile", "Role", "Client", "Status"], placed.map((m) => [m.name, m.mobile, m.role, m.client, m.status]))) +
    section("Projects", `${count(projects.length)} joinings by ${count(people)} members, listed project by project. Dates are as recorded in the project portal and may not be the actual joining dates. The same list is in the attached Excel file.`, projectHtml)
  );

  const workbook = XLSX.utils.book_new();
  const addSheet = (name, headers, rows, widths) => {
    const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    sheet["!cols"] = widths.map((wch) => ({ wch }));
    sheet["!autofilter"] = { ref: sheet["!ref"] };
    XLSX.utils.book_append_sheet(workbook, sheet, name);
  };
  addSheet("Project joined", ["S.No.", "Name", "Mobile", "Project", "Client", "Joined on"],
    [...projects].sort((a, b) => a.project.localeCompare(b.project) || byName(a, b))
      .map((m, i) => [i + 1, m.name, m.mobile, m.project, m.client, m.joinedOn ? formatDay(m.joinedOn) : ""]),
    [7, 28, 14, 60, 42, 14]);
  addSheet("Recruitment joined", ["S.No.", "Name", "Mobile", "Role", "Client", "Status"],
    placed.map((m, i) => [i + 1, m.name, m.mobile, m.role, m.client, m.status]), [7, 28, 14, 55, 42, 10]);

  return {
    subject: `Weekly Members Joined: Projects and Recruitment (${today})`,
    text: `Members joined as on ${today}: ${projects.length} in projects, ${placed.length - left} via recruitment (${left} left). The full list is in the attached Excel file.`,
    html,
    attachments: [{ filename: `Members Joined ${today}.xlsx`, content: XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) }],
  };
}
