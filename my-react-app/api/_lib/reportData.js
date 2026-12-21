import { loadAllMembersFromSnapshot } from "./memberSnapshot.js";

// Projects run by TCS are shown/filtered elsewhere (RequirementsPage) as
// "Temp Staffing" rather than "Project" — same company match used here.
const TCS_TEMP_STAFFING_COMPANY = "Tata Consultancy Services Pvt Ltd";

const MONTH_LOOKUP = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

// Legacy `users` records were imported from several CSV batches over time,
// so the "when was this member added" value can live under any of these
// keys and can be a plain string, an ISO date, or a real Firestore Timestamp.
const ENTRY_DATE_FIELDS = [
  "entry_date", "registration_date", "Entry Date", "Registration Date",
  "created_time", "createdAt", "created_at", "Created Time", "CreatedAt", "Created At",
];

function firstPresentValue(data, keys) {
  for (const key of keys) {
    const value = data[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return null;
}

function parseLooseDate(value) {
  if (value === null || value === undefined) return null;
  if (typeof value.toDate === "function") {
    const parsed = value.toDate();
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;

  const text = String(value).trim();
  if (!text) return null;

  // A full ISO timestamp ("2026-12-16T09:32:09.463Z") is a real instant: keep its
  // time so it lands on the right IST day.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) {
    const parsed = new Date(text);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }

  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const parsed = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const dmy = text.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
  if (dmy) {
    const parsed = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const dMonY = text.match(/^(\d{1,2})[- ]([A-Za-z]{3,})[- ](\d{4})/);
  if (dMonY) {
    const month = MONTH_LOOKUP[dMonY[2].slice(0, 3).toLowerCase()];
    if (month !== undefined) {
      const parsed = new Date(Number(dMonY[3]), month, Number(dMonY[1]));
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    }
  }

  const fallback = new Date(text);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

function isWithinRange(date, start, end) {
  return date >= start && date < end;
}

// The team works in IST, but Vercel functions run in UTC — so "today" is the IST
// calendar day, computed explicitly instead of from the server clock's timezone.
// The dashboard pages the report links to filter by the same IST days.
const IST_OFFSET_MS = 330 * 60 * 1000;

function istDayStart(now = new Date()) {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - IST_OFFSET_MS);
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

// YYYY-MM-DD of the IST day an IST-midnight Date starts.
function istIso(date) {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

// Same rule as the dashboard (hasDisplayName in src/utils/memberFields.js): a
// member counts only with a display name or a first/last name — nameless
// sign-ups are hidden on the Members List, so they are not counted here either.
const NAME_FIELDS = ["display_name", "displayName", "first_name", "last_name"];
function hasMemberName(data) {
  const text = (value) => (value === null || value === undefined ? "" : String(value).trim());
  return [data.display_name, data.displayName, `${text(data.first_name)} ${text(data.last_name)}`].some((value) => {
    const t = text(value);
    return Boolean(t) && !/^(no\s*name|new\s*user)$/i.test(t);
  });
}

// One scan of users: the ids of members who have a name, plus each one's entry
// date. Every member count in the report is limited to these ids.
// Uses the daily member snapshot plus changes since (a handful of reads, and
// the same member set the dashboard shows); falls back to a full users scan
// (~18,700 reads) only when there is no snapshot from the last 36 hours.
async function loadNamedMembers(db) {
  const entryDates = new Map(); // id -> entry Date (or null)
  try {
    const fromSnapshot = await loadAllMembersFromSnapshot(db);
    if (fromSnapshot) {
      for (const [id, data] of fromSnapshot.members) {
        if (!hasMemberName(data)) continue;
        entryDates.set(id, parseLooseDate(firstPresentValue(data, ENTRY_DATE_FIELDS)));
      }
      return entryDates;
    }
  } catch (error) {
    console.error("report: member snapshot unavailable, scanning users instead:", error);
    entryDates.clear();
  }

  const snapshot = await db.collection("users").select(...ENTRY_DATE_FIELDS, ...NAME_FIELDS).get();
  snapshot.forEach((doc) => {
    const data = doc.data();
    if (!hasMemberName(data)) return;
    entryDates.set(doc.id, parseLooseDate(firstPresentValue(data, ENTRY_DATE_FIELDS)));
  });
  return entryDates;
}

function countNewMembersInRange(named, start, end) {
  let count = 0;
  for (const date of named.values()) if (date && isWithinRange(date, start, end)) count += 1;
  return count;
}

// `communityjobs` is a small, separately-managed collection distinct from
// `jobsmaster` (the structured client requirements pipeline) — it's the
// literal match for the "Community job posted?" checklist item.
async function countCommunityJobsPostedInRange(db, start, end) {
  const snapshot = await db.collection("communityjobs").select("job_postedon", "job_isdraft").get();
  let count = 0;
  snapshot.forEach((doc) => {
    const data = doc.data();
    if (data.job_isdraft) return;
    const posted = parseLooseDate(data.job_postedon);
    if (posted && isWithinRange(posted, start, end)) count += 1;
  });
  return count;
}

// `workshop_postedon` is stored in mixed formats (ISO datetime, "DD-MMM-YYYY")
// depending on when the workshop was created — same loose-parse as jobs.
async function countWorkshopsPostedInRange(db, start, end) {
  const snapshot = await db.collection("workshopsmaster").select("workshop_postedon", "workshop_isdraft").get();
  let count = 0;
  snapshot.forEach((doc) => {
    const data = doc.data();
    if (data.workshop_isdraft) return;
    const posted = parseLooseDate(data.workshop_postedon);
    if (posted && isWithinRange(posted, start, end)) count += 1;
  });
  return count;
}

// Real status values: communityjobs uses job_status "Open" (no "Closed"/"Active"
// convention like jobsmaster), workshopsmaster uses workshop_status "Active"
// for a currently-running workshop (also "Completed"/"Archived"). Both
// excluded-draft, select()-then-filter client-side to avoid a composite index.
async function countOpenCommunityJobs(db) {
  const snapshot = await db.collection("communityjobs").select("job_status", "job_isdraft").get();
  let count = 0;
  snapshot.forEach((doc) => {
    const data = doc.data();
    if (!data.job_isdraft && data.job_status === "Open") count += 1;
  });
  return count;
}

async function countActiveWorkshops(db) {
  const snapshot = await db.collection("workshopsmaster").select("workshop_status", "workshop_isdraft").get();
  let count = 0;
  snapshot.forEach((doc) => {
    const data = doc.data();
    if (!data.workshop_isdraft && data.workshop_status === "Active") count += 1;
  });
  return count;
}

const countOf = (query) => query.count().get().then((snap) => snap.data().count);

// Live projects use either status "Active" or "Open"; drafts aren't live.
// TCS-run projects are "Temp Staffing" (the TCS City Requirement row), so the
// Project Requirement row counts every other company. Both rows count only
// open, non-draft projects — the old TCS row also counted archived ones.
const OPEN_PROJECT_STATUSES = new Set(["active", "open"]);

async function countOpenProjects(db) {
  const snapshot = await db.collection("projectsmaster")
    .select("project_status", "project_isdraft", "project_company")
    .get();
  let tcs = 0;
  let projects = 0;
  snapshot.forEach((doc) => {
    const data = doc.data();
    if (data.project_isdraft === true) return;
    if (!OPEN_PROJECT_STATUSES.has(String(data.project_status || "").trim().toLowerCase())) return;
    if (String(data.project_company || "").trim() === TCS_TEMP_STAFFING_COMPANY) tcs += 1;
    else projects += 1;
  });
  return { tcs, projects };
}

const BLANK = "";

// A metric failing (e.g. a Firestore composite index that hasn't been
// created yet for a new query shape) should blank that one row, not take
// down the whole report.
async function safe(promise, label, fallback = BLANK) {
  try {
    return await promise;
  } catch (error) {
    console.error(`daily report: "${label}" metric failed:`, error?.message || error);
    return fallback;
  }
}

// Distinct members with at least one interaction logged today. A `where` on
// createdAt here would need a COLLECTION_GROUP index this project doesn't
// have — the collection is small (low hundreds of docs), so an unfiltered
// scan + client-side date filter avoids needing that index at all.
async function countMembersInteractedToday(db, today, tomorrow, named) {
  const snapshot = await db.collectionGroup("interactions").select("createdAt").get();
  const memberIds = new Set();
  snapshot.forEach((doc) => {
    const createdAt = parseLooseDate(doc.data().createdAt);
    if (!createdAt || createdAt < today || createdAt >= tomorrow) return;
    const owner = doc.ref.parent.parent;
    // Only interactions logged on a member (users/{id}/interactions) — the same
    // set the Members List link shows.
    if (owner && owner.parent?.id === "users" && named.has(owner.id)) memberIds.add(owner.id);
  });
  return memberIds.size;
}

// A rating is an interaction with a rating type other than "not_rated" and at
// least one star given — the same rule as the Members List "Is Rated?" filter.
const isRatedInteraction = (data) =>
  Boolean(data.ratingType) &&
  data.ratingType !== "not_rated" &&
  // Hand-entered work ratings no longer count: work ratings come from the client portal.
  data.ratingType !== "work_related" &&
  (Number(data.boRating) > 0 || Number(data.referrerRating) > 0);

// Distinct named members who were rated in the range (by the rating's createdAt).
async function countMembersRatedInRange(db, start, end, named) {
  const snapshot = await db.collectionGroup("interactions")
    .select("createdAt", "ratingType", "workRating", "boRating", "referrerRating")
    .get();
  const memberIds = new Set();
  snapshot.forEach((doc) => {
    const data = doc.data();
    if (!isRatedInteraction(data)) return;
    const createdAt = parseLooseDate(data.createdAt);
    if (!createdAt || createdAt < start || createdAt >= end) return;
    const owner = doc.ref.parent.parent;
    if (owner && owner.parent?.id === "users" && named.has(owner.id)) memberIds.add(owner.id);
  });
  return memberIds.size;
}

// `skillsUpdatedAt` is a real Firestore Timestamp set whenever a member's
// skills/tags are written — a single-field range query on one collection,
// so unlike the interactions collection group this needs no extra index.
async function countMembersTaggedToday(db, today, tomorrow, named) {
  const snapshot = await db.collection("users").where("skillsUpdatedAt", ">=", today).where("skillsUpdatedAt", "<", tomorrow).select().get();
  return snapshot.docs.filter((doc) => named.has(doc.id)).length;
}

// Allocations (CV Recommended) made in the range, for named members only.
async function countAllocationsInRange(db, start, end, named) {
  const snapshot = await db.collection("allocations").where("allocatedAt", ">=", start).where("allocatedAt", "<", end).select("userId").get();
  return snapshot.docs.filter((doc) => named.has(doc.data().userId)).length;
}

// Regional Partner isn't its own collection — it's a flag on the member's own
// `users` doc (`is_regional_partner` + `regional_partner_status` +
// `regional_partner_criteria` + `regional_partner_marked_at`), set via
// MemberListPage's "Mark Partner" action. A single equality filter needs no
// composite index; status/date filtering happens client-side below.
async function fetchRegionalPartners(db) {
  const snapshot = await db
    .collection("users")
    .where("is_regional_partner", "==", true)
    .select("regional_partner_status", "regional_partner_marked_at")
    .get();
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

function countActivePartners(partners, named) {
  return partners.filter((p) => named.has(p.id) && p.regional_partner_status !== "Inactive").length;
}

function countNewActivePartnersInRange(partners, start, end, named) {
  return partners.filter((p) => {
    if (!named.has(p.id) || p.regional_partner_status === "Inactive") return false;
    const markedAt = parseLooseDate(p.regional_partner_marked_at);
    return markedAt && isWithinRange(markedAt, start, end);
  }).length;
}

// Builds the daily report as a set of grid-table sections: an overview
// table, a "today" table of daily activity, and a status table for open
// jobs/projects/TCS requirements.
export async function buildDailyReport(db) {
  const today = istDayStart();
  const tomorrow = addDays(today, 1);
  // Members without a name are left out of every member count below.
  const named = await loadNamedMembers(db);

  const [
    totalMembers,
    newMembersToday,
    regionalPartners,
    membersTaggedToday,
    membersInteractedToday,
    membersRatedToday,
    workshopsPostedToday,
    communityJobsPostedToday,
    cvRecommendedToday,
    jobsOpen,
    openProjects,
    communityJobsOpen,
    activeWorkshops,
  ] = await Promise.all([
    named.size,
    countNewMembersInRange(named, today, tomorrow),
    safe(fetchRegionalPartners(db), "Regional Partners", []),
    safe(countMembersTaggedToday(db, today, tomorrow, named), "Members Tagged Today"),
    safe(countMembersInteractedToday(db, today, tomorrow, named), "Members Interacted Today"),
    safe(countMembersRatedInRange(db, today, tomorrow, named), "Members Rated Today"),
    safe(countWorkshopsPostedInRange(db, today, tomorrow), "Workshops Posted Today"),
    safe(countCommunityJobsPostedInRange(db, today, tomorrow), "Community Jobs Posted Today"),
    safe(
      countAllocationsInRange(db, today, tomorrow, named),
      "CV Recommended Today"
    ),
    safe(countOf(db.collection("jobsmaster").where("job_status", "==", "Open").where("job_isdraft", "==", false)), "Jobs Open"),
    safe(countOpenProjects(db), "Projects Open", { tcs: BLANK, projects: BLANK }),
    safe(countOpenCommunityJobs(db), "Community Jobs Open"),
    safe(countActiveWorkshops(db), "Active Workshops"),
  ]);

  const totalPartners = countActivePartners(regionalPartners, named);
  const newPartnersToday = countNewActivePartnersInRange(regionalPartners, today, tomorrow, named);

  const overview = {
    headers: ["Total Existing Members", "Total Regional Partners"],
    rows: [[totalMembers, totalPartners]],
  };

  const link = (linkPath) => ({ linkPath, label: "View" });

  // Deep links open the page already filtered to the same IST day the count
  // covers: Members List (?taggedFrom / ?interactedFrom / ?from), Workshops
  // (?postedFrom), Community Jobs (?postedFrom) and Requirements (?allocatedFrom
  // opens the All Allocated Members popup for that range).
  const todayIso = istIso(today);

  const todaysReport = {
    headers: ["Metric", "Count", "Link"],
    rows: [
      ["New Members Added", newMembersToday, link(`/memberlist?from=${todayIso}&to=${todayIso}`)],
      ["Members Tagged", membersTaggedToday, link(`/memberlist?taggedFrom=${todayIso}&taggedTo=${todayIso}`)],
      ["Members Interacted", membersInteractedToday, link(`/memberlist?interactedFrom=${todayIso}&interactedTo=${todayIso}`)],
      ["Members Rated", membersRatedToday, link(`/memberlist?ratedFrom=${todayIso}&ratedTo=${todayIso}`)],
      ["Workshop Posted", workshopsPostedToday, link(`/training?postedFrom=${todayIso}&postedTo=${todayIso}`)],
      ["Community Job Posted", communityJobsPostedToday, link(`/community-jobs?postedFrom=${todayIso}&postedTo=${todayIso}`)],
      ["CV Recommended", cvRecommendedToday, link(`/requirements?allocatedFrom=${todayIso}&allocatedTo=${todayIso}`)],
    ],
  };

  const status = {
    headers: ["Item", "Value", "Link"],
    rows: [
      ["TCS City Requirement (Open)", openProjects.tcs, link(`/requirements?filter=${encodeURIComponent("Temp Staffing")}&status=open`)],
      ["Project Requirement (Open)", openProjects.projects, link(`/requirements?filter=${encodeURIComponent("Projects")}&status=open`)],
      ["No. of Recruitment Profile Working (Open Jobs)", jobsOpen, link(`/requirements?filter=${encodeURIComponent("Recruitment")}&status=open`)],
      ["No. of Community Jobs (Open)", communityJobsOpen, link("/community-jobs?status=Open")],
      ["No. of Workshops (Active)", activeWorkshops, link("/training?status=Upcoming")],
    ],
  };

  const regionalPartnerReport = {
    headers: ["Metric", "Count", "Link"],
    rows: [
      ["Total Regional Partners", totalPartners, link("/memberlist")],
      ["New Regional Partners Added", newPartnersToday, link("/memberlist")],
    ],
  };

  return { overview, todaysReport, status, regionalPartnerReport };
}

// Same shape as buildDailyReport, but the activity table covers the trailing
// 7 days (Sun–Sat of the week ending "today") instead of a single day — the
// two date-range metrics (`countMembersTaggedToday`/`countMembersInteractedToday`)
// already take a start/end pair, so only the single-day counters needed a
// range-based counterpart (added above as `*InRange`).
export async function buildWeeklyReport(db) {
  const today = istDayStart();
  const tomorrow = addDays(today, 1);
  const weekStart = addDays(today, -6);
  // Members without a name are left out of every member count below.
  const named = await loadNamedMembers(db);

  const [
    totalMembers,
    newMembersThisWeek,
    regionalPartners,
    membersTaggedThisWeek,
    membersInteractedThisWeek,
    membersRatedThisWeek,
    workshopsPostedThisWeek,
    communityJobsPostedThisWeek,
    cvRecommendedThisWeek,
    jobsOpen,
    openProjects,
    communityJobsOpen,
    activeWorkshops,
  ] = await Promise.all([
    named.size,
    countNewMembersInRange(named, weekStart, tomorrow),
    safe(fetchRegionalPartners(db), "Regional Partners", []),
    safe(countMembersTaggedToday(db, weekStart, tomorrow, named), "Members Tagged This Week"),
    safe(countMembersInteractedToday(db, weekStart, tomorrow, named), "Members Interacted This Week"),
    safe(countMembersRatedInRange(db, weekStart, tomorrow, named), "Members Rated This Week"),
    safe(countWorkshopsPostedInRange(db, weekStart, tomorrow), "Workshops Posted This Week"),
    safe(countCommunityJobsPostedInRange(db, weekStart, tomorrow), "Community Jobs Posted This Week"),
    safe(
      countAllocationsInRange(db, weekStart, tomorrow, named),
      "CV Recommended This Week"
    ),
    safe(countOf(db.collection("jobsmaster").where("job_status", "==", "Open").where("job_isdraft", "==", false)), "Jobs Open"),
    safe(countOpenProjects(db), "Projects Open", { tcs: BLANK, projects: BLANK }),
    safe(countOpenCommunityJobs(db), "Community Jobs Open"),
    safe(countActiveWorkshops(db), "Active Workshops"),
  ]);

  const totalPartners = countActivePartners(regionalPartners, named);
  const newPartnersThisWeek = countNewActivePartnersInRange(regionalPartners, weekStart, tomorrow, named);

  const overview = {
    headers: ["Total Existing Members", "Total Regional Partners"],
    rows: [[totalMembers, totalPartners]],
  };

  const link = (linkPath) => ({ linkPath, label: "View" });

  const weekStartIso = istIso(weekStart);
  const todayIso = istIso(today);
  const range = (fromKey, toKey) => `${fromKey}=${weekStartIso}&${toKey}=${todayIso}`;

  const weeksReport = {
    headers: ["Metric", "Count", "Link"],
    rows: [
      ["New Members Added", newMembersThisWeek, link(`/memberlist?from=${weekStartIso}&to=${todayIso}`)],
      ["Members Tagged", membersTaggedThisWeek, link(`/memberlist?${range("taggedFrom", "taggedTo")}`)],
      ["Members Interacted", membersInteractedThisWeek, link(`/memberlist?${range("interactedFrom", "interactedTo")}`)],
      ["Members Rated", membersRatedThisWeek, link(`/memberlist?${range("ratedFrom", "ratedTo")}`)],
      ["Workshops Posted", workshopsPostedThisWeek, link(`/training?${range("postedFrom", "postedTo")}`)],
      ["Community Jobs Posted", communityJobsPostedThisWeek, link(`/community-jobs?${range("postedFrom", "postedTo")}`)],
      ["CV Recommended", cvRecommendedThisWeek, link(`/requirements?${range("allocatedFrom", "allocatedTo")}`)],
    ],
  };

  const status = {
    headers: ["Item", "Value", "Link"],
    rows: [
      ["TCS City Requirement (Open)", openProjects.tcs, link(`/requirements?filter=${encodeURIComponent("Temp Staffing")}&status=open`)],
      ["Project Requirement (Open)", openProjects.projects, link(`/requirements?filter=${encodeURIComponent("Projects")}&status=open`)],
      ["No. of Recruitment Profile Working (Open Jobs)", jobsOpen, link(`/requirements?filter=${encodeURIComponent("Recruitment")}&status=open`)],
      ["No. of Community Jobs (Open)", communityJobsOpen, link("/community-jobs?status=Open")],
      ["No. of Workshops (Active)", activeWorkshops, link("/training?status=Upcoming")],
    ],
  };

  const regionalPartnerReport = {
    headers: ["Metric", "Count", "Link"],
    rows: [
      ["Total Regional Partners", totalPartners, link("/memberlist")],
      ["New Regional Partners Added", newPartnersThisWeek, link("/memberlist")],
    ],
  };

  return { overview, weeksReport, status, regionalPartnerReport, weekStart, weekEnd: today };
}
