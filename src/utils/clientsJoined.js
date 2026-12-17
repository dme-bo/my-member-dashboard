// Members who joined a client project, from the project portal
// (/api/clients-joined, proxied server-side so the API key stays private).
//
// Used by the Members Master List "Project" filter: each member's joined
// projects are added to the projects already on their own `projects` field.
// Matched by user id first, then by the last 10 digits of the mobile number.

const CACHE_TTL_MS = 5 * 60_000;
let cache = null; // { timestamp, data }
let inFlight = null;

export const EMPTY_CLIENTS_JOINED = {
  projectTitles: [],
  projectsByUserId: new Map(),
  projectsByPhone: new Map(),
  clientNames: [],
  clientsByUserId: new Map(),
  clientsByPhone: new Map(),
  workByUserId: new Map(),
  workByPhone: new Map(),
};

export const phoneKey = (value) => {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
};

const addTo = (map, key, project) => {
  if (!key) return;
  const set = map.get(key) || new Set();
  set.add(project);
  map.set(key, set);
};

async function fetchClientsJoined() {
  const response = await fetch("/api/clients-joined");
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Clients joined request failed (${response.status}).`);

  const titles = new Set();
  const projectsByUserId = new Map();
  const projectsByPhone = new Map();
  // Client names: from the operations CRM's leads (matched by client_id
  // server-side), else the portal's own client name.
  const clientNames = new Set((result.clients || []).map((client) => client.name).filter(Boolean));
  const clientsByUserId = new Map();
  const clientsByPhone = new Map();
  // Work-related ratings: one entry per project a member joined, with the
  // client's rating of them (null until the client rates).
  const workByUserId = new Map();
  const workByPhone = new Map();

  for (const project of result.projects || []) {
    if (project.title) titles.add(project.title);
  }
  for (const member of result.members || []) {
    if (!member.project) continue;
    titles.add(member.project);
    addTo(projectsByUserId, member.userId, member.project);
    addTo(projectsByPhone, phoneKey(member.mobile), member.project);
    if (member.status === "joined") {
      const entry = { project: member.project, client: member.client || "", joinedOn: member.joinedOn || "", rating: member.rating || null };
      const push = (map, key) => { if (key) map.set(key, [...(map.get(key) || []), entry]); };
      push(workByUserId, member.userId);
      push(workByPhone, phoneKey(member.mobile));
    }
    if (member.client) {
      clientNames.add(member.client);
      addTo(clientsByUserId, member.userId, member.client);
      addTo(clientsByPhone, phoneKey(member.mobile), member.client);
    }
  }

  return {
    projectTitles: Array.from(titles).sort((a, b) => a.localeCompare(b)),
    projectsByUserId,
    projectsByPhone,
    clientNames: Array.from(clientNames).sort((a, b) => a.localeCompare(b)),
    clientsByUserId,
    clientsByPhone,
    workByUserId,
    workByPhone,
  };
}

export function loadClientsJoined() {
  if (cache && Date.now() - cache.timestamp < CACHE_TTL_MS) return Promise.resolve(cache.data);
  if (inFlight) return inFlight;
  inFlight = fetchClientsJoined()
    .then((data) => {
      cache = { timestamp: Date.now(), data };
      return data;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

// Projects a member joined according to the portal (empty array if none).
export function joinedProjectsFor(member, data) {
  const byId = data.projectsByUserId.get(member.id);
  const byPhone = data.projectsByPhone.get(phoneKey(member.phone_number));
  if (!byId && !byPhone) return [];
  return Array.from(new Set([...(byId || []), ...(byPhone || [])]));
}

// Clients whose project a member is tagged to / joined (empty array if none).
export function clientsFor(member, data) {
  const byId = data.clientsByUserId.get(member.id);
  const byPhone = data.clientsByPhone.get(phoneKey(member.phone_number));
  if (!byId && !byPhone) return [];
  return Array.from(new Set([...(byId || []), ...(byPhone || [])]));
}

// Work-related ratings for a member from the client portal: one entry per
// project joined — { project, client, joinedOn, rating: { stars, comment,
// ratedBy, ratedAt } | null }. Matched by user id, then by mobile number.
export function clientWorkRatingsFor(member, data) {
  const byId = data.workByUserId?.get(member.id) || [];
  const byPhone = data.workByPhone?.get(phoneKey(member.phone_number)) || [];
  const seen = new Set();
  return [...byId, ...byPhone].filter((entry) => {
    const key = `${entry.project}|${entry.client}|${entry.joinedOn}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
