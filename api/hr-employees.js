import clientsJoined from "./_lib/handlers/clients-joined.js";
import memberSnapshot from "./_lib/handlers/member-snapshot.js";
import sendJoinedMails from "./_lib/handlers/send-joined-mails.js";

const HR_EMPLOYEES_API_URL = "https://hr.briskolive.com/api/external/employees";

// Also serves /api/clients-joined (vercel.json rewrites it to ?action=clients-joined)
// — Vercel Hobby allows at most 12 functions per deployment.
export default async function handler(req, res) {
  if (req.query?.action === "clients-joined") return clientsJoined(req, res);
  // Also /api/member-snapshot and /api/build-member-snapshot (see memberSnapshot.js).
  if (req.query?.action === "member-snapshot" || req.query?.action === "build-member-snapshot") return memberSnapshot(req, res);

  // Also /api/send-joined-mails: weekly ratings + members-joined mails.
  if (req.query?.action === "send-joined-mails") return sendJoinedMails(req, res);

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const apiKey = process.env.HR_EMPLOYEES_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: "Missing HR_EMPLOYEES_API_KEY environment variable." });
    }

    const response = await fetch(HR_EMPLOYEES_API_URL, {
      method: "GET",
      headers: { "x-api-key": apiKey },
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("HR employees API error:", response.status, errorText);
      return res.status(502).json({ error: "Failed to fetch employees from HR API." });
    }

    const data = await response.json();
    const rawEmployees = Array.isArray(data) ? data : data?.employees || data?.data || [];

    const employees = rawEmployees
      .filter((employee) => employee.is_current === true)
      .map((employee) => ({
        name: employee.name || employee.full_name || employee.employee_name || "",
        email: employee.email || employee.email_id || employee.work_email || "",
      }))
      .filter((employee) => employee.name || employee.email)
      .sort((a, b) => a.name.localeCompare(b.name));

    return res.status(200).json({ employees });
  } catch (error) {
    console.error("hr-employees error:", error);
    return res.status(500).json({ error: "Failed to fetch employees." });
  }
}
