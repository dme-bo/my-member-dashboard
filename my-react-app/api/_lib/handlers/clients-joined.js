// Proxies the project portal's "clients joined" feed: which members joined
// which client project. Server-side so the x-api-key stays out of the client
// bundle. The upstream records also carry Aadhaar/PAN/email — only the fields
// the Member List needs are passed on, never the ID numbers.
const CLIENTS_JOINED_API_URL = "https://briskolive-project-portal.vercel.app/api/clients-joined";

// Client names come from the operations CRM's leads: a client's client_id is
// the id of its lead there. If leads can't be read, the portal's own client
// name is used instead, so the filter still works.
const LEADS_API_URL = "https://operations.briskolive.com/api/leads";

const clean = (value) => String(value ?? "").trim();

// The work-related rating a client gave a member on the portal. Passed on as
// { stars, label, blacklisted, comment, ratedBy, ratedAt } (null when not rated).
// Accepts a plain number or an object. A blacklisted member comes as
// { stars: "blacklisted", blacklisted: true, label: "Blacklisted", ... }: kept with stars 0.
const normalizeRating = (value) => {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "object") {
    const rawStars = value.rating ?? value.stars ?? value.value ?? value.score;
    const blacklisted = value.blacklisted === true || /blacklist/i.test(String(rawStars ?? ""));
    const stars = Number(rawStars);
    if (!blacklisted && (!Number.isFinite(stars) || stars <= 0)) return null;
    return {
      stars: blacklisted ? 0 : stars,
      blacklisted,
      label: clean(value.label),
      comment: clean(value.comment ?? value.remarks ?? value.feedback ?? value.review),
      ratedBy: clean(value.ratedBy ?? value.rated_by ?? value.by),
      ratedAt: clean(value.ratedAt ?? value.rated_at ?? value.ratedOn ?? value.rated_on ?? value.date),
    };
  }
  const stars = Number(value);
  return Number.isFinite(stars) && stars > 0 ? { stars, comment: "", ratedBy: "", ratedAt: "" } : null;
};

const firstText = (record, keys) => {
  for (const key of keys) {
    const value = clean(record?.[key]);
    if (value) return value;
  }
  return "";
};

// lead id -> client name. Never throws: returns an empty map on any failure.
async function fetchLeadNames() {
  const names = new Map();
  try {
    const headers = process.env.LEADS_API_KEY ? { "x-api-key": process.env.LEADS_API_KEY } : {};
    const response = await fetch(LEADS_API_URL, { headers, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
      console.error("Leads API error:", response.status);
      return names;
    }
    const data = await response.json();
    const leads = Array.isArray(data) ? data : data?.leads || data?.data || data?.results || [];
    for (const lead of Array.isArray(leads) ? leads : []) {
      const id = firstText(lead, ["_id", "id", "lead_id", "leadId", "client_id", "clientId"]);
      const name = firstText(lead, ["client_name", "clientName", "company_name", "companyName", "company", "organization", "organisation", "name"]);
      if (id && name) names.set(id, name);
    }
  } catch (error) {
    console.error("Leads API unreachable:", error?.cause?.code || error?.message || error);
  }
  return names;
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const apiKey = process.env.CLIENTS_JOINED_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: "Missing CLIENTS_JOINED_API_KEY environment variable." });
    }

    const [response, leadNames] = await Promise.all([
      fetch(CLIENTS_JOINED_API_URL, { headers: { "x-api-key": apiKey } }),
      fetchLeadNames(),
    ]);
    if (!response.ok) {
      console.error("Clients joined API error:", response.status, await response.text());
      return res.status(502).json({ error: "Failed to fetch clients joined." });
    }

    const data = await response.json();
    const clients = Array.isArray(data?.clients) ? data.clients : [];

    const projects = [];
    const members = [];
    for (const client of clients) {
      const clientId = clean(client.client_id);
      const clientName = leadNames.get(clientId) || clean(client.client);
      for (const project of Array.isArray(client.projects) ? client.projects : []) {
        const title = clean(project.title);
        if (title) projects.push({ id: clean(project.id), title, clientId, client: clientName, joined: Number(project.joined) || 0 });
      }
      // `members` = everyone tagged to the client's project; `users` = those who joined.
      const lists = [
        [client.members, "tagged"],
        [client.users, "joined"],
      ];
      for (const [list, status] of lists) {
        for (const user of Array.isArray(list) ? list : []) {
          const project = clean(user.project);
          if (!project) continue;
          members.push({
            userId: clean(user.userId),
            mobile: clean(user.mobile),
            project,
            clientId,
            client: clientName,
            status,
            joinedOn: clean(user.joinedOn),
            rating: normalizeRating(user.rating),
          });
        }
      }
    }

    // Private: the response names members, so it must not sit in a shared CDN cache.
    res.setHeader("Cache-Control", "private, max-age=300");
    const clientsList = clients.map((client) => {
      const clientId = clean(client.client_id);
      return { clientId, name: leadNames.get(clientId) || clean(client.client), fromLeads: leadNames.has(clientId) };
    }).filter((client) => client.name);

    return res.status(200).json({
      generatedAt: data?.generatedAt || null,
      leadsAvailable: leadNames.size > 0,
      clients: clientsList,
      projects,
      members,
    });
  } catch (error) {
    console.error("clients-joined error:", error);
    return res.status(500).json({ error: "Failed to fetch clients joined." });
  }
}
