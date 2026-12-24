// Member engagement for the Members Master List summary line.
//
// Which members have engaged with BO, per area. Same rules as the member
// detail popup's BO Journey tab, but computed for every member at once:
//   - Projects / TCS: applied in the member app (users/{uid}/projects_applied),
//     split by project_company === TCS (see requirementApplicants.js).
//   - Workshops attended: marked Present on the training session, or in the
//     workshop's app attendance list and not hand-marked Absent.
//   - Allocations: CV allocated to a requirement (allocations.userId).
//   - Jobs shortlisted / placed: the external recruitment tracker's
//     finalStatus. That feed takes ~40s, so it is loaded separately (saved copy
//     first, see trackerCache.js) and the summary fills those numbers in.
// Only data linked by member id is counted (no phone matching of legacy forms),
// except shortlisted / placed: many tracker records have no userId, so those are
// matched by mobile number (shortlistedPhones / placedPhones).
import { collection, collectionGroup, db, getDocs, query, select } from "../firestoreClient";
import { loadRequirementApplicants } from "./requirementApplicants";
import { phoneKey } from "./clientsJoined";

// Recruitment tracker final statuses — keep in step with MemberDetailModal.
export const SHORTLISTED_OR_LATER = new Set(["shortlisted", "selected", "ol received", "ol accepted", "ol not received", "joined", "not joined", "left"]);
export const JOINED_STATUSES = new Set(["joined", "left"]); // "Left" = had joined, then left

const CACHE_TTL_MS = 5 * 60 * 1000;

// Workshop registrations don't share one date field name; first one present wins.
const REGISTRATION_DATE_FIELDS = ["applied_at", "appliedAt", "registered_at", "registeredAt", "created_at", "createdAt", "created_time", "timestamp"];

// Firestore Timestamp / {seconds} / ISO string / Date -> epoch ms (null if unknown)
const toMs = (value) => {
  if (!value) return null;
  if (typeof value.toMillis === "function") return value.toMillis();
  const seconds = value.seconds ?? value._seconds;
  if (typeof seconds === "number") return seconds * 1000;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? null : parsed;
};

const memberIdOf = (snapDoc) => {
  const data = snapDoc.data() || {};
  return data.user_id || data.uid || data.userId || snapDoc.id;
};

// Cache helper: one shared in-flight request, reused for CACHE_TTL_MS, retried after a failure.
const cached = (fetcher) => {
  let entry = null; // { at, promise }
  return () => {
    if (entry && Date.now() - entry.at < CACHE_TTL_MS) return entry.promise;
    const promise = fetcher();
    entry = { at: Date.now(), promise };
    promise.catch(() => { entry = null; });
    return promise;
  };
};

async function fetchFirestoreEngagement() {
  const [requirementData, workshopAppliedSnap, workshopsSnap, attendanceSnap, sessionsSnap, allocationsSnap] = await Promise.all([
    loadRequirementApplicants(),
    // Full docs (small collection): the registration date's field name varies.
    getDocs(collectionGroup(db, "workshop_users_applied")),
    getDocs(query(collection(db, "workshopsmaster"), select("workshop_title", "workshop_start_date"))),
    getDocs(query(collectionGroup(db, "attendance"), select("user_id", "uid", "userId"))),
    getDocs(query(collection(db, "trainingsessions"), select("workshopId", "attendance"))),
    getDocs(query(collection(db, "allocations"), select("userId"))),
  ]);

  const jobs = new Set();
  const projects = new Set();
  const tcs = new Set();
  requirementData.labelsByMember.forEach((labels, memberId) => {
    labels.forEach((label) => {
      if (label.startsWith("Job:")) jobs.add(memberId);
      else if (label.startsWith("TCS:")) tcs.add(memberId);
      else if (label.startsWith("Project:")) projects.add(memberId);
    });
  });

  // workshop/session id -> Map(member id -> "present" | "absent") hand-marked on the session
  const handMarked = new Map();
  sessionsSnap.docs.forEach((sessionDoc) => {
    const session = sessionDoc.data() || {};
    const key = session.workshopId || sessionDoc.id;
    Object.entries(session.attendance || {}).forEach(([memberId, mark]) => {
      if (!mark?.status) return;
      if (!handMarked.has(key)) handMarked.set(key, new Map());
      handMarked.get(key).set(memberId, mark.status);
    });
  });

  const attendedKeys = new Set(); // "workshopId|memberId"
  attendanceSnap.docs.forEach((attendanceDoc) => {
    const workshopRef = attendanceDoc.ref.parent?.parent;
    if (workshopRef?.parent?.id !== "workshopsmaster") return; // other "attendance" subcollections
    const memberId = memberIdOf(attendanceDoc);
    if (handMarked.get(workshopRef.id)?.get(memberId) === "absent") return;
    attendedKeys.add(`${workshopRef.id}|${memberId}`);
  });
  handMarked.forEach((marks, workshopId) => {
    marks.forEach((status, memberId) => {
      if (status === "present") attendedKeys.add(`${workshopId}|${memberId}`);
    });
  });
  const workshops = new Set();
  attendedKeys.forEach((key) => workshops.add(key.slice(key.indexOf("|") + 1)));

  // Applications with their dates, for the Excel export:
  // member id -> { Job: [{ title, at }], Project: [...], TCS: [...], Workshop: [...] }
  const applications = new Map();
  const addApplication = (memberId, type, title, at) => {
    if (!applications.has(memberId)) applications.set(memberId, { Job: [], Project: [], TCS: [], Workshop: [] });
    applications.get(memberId)[type].push({ title, at: at ?? null });
  };
  requirementData.requirements.forEach((requirement) => {
    const title = requirement.company && requirement.type !== "TCS" ? `${requirement.title} • ${requirement.company}` : requirement.title;
    requirement.appliedAt.forEach((at, memberId) => addApplication(memberId, requirement.type, title, at));
  });

  const workshopInfo = new Map();
  workshopsSnap.docs.forEach((workshopDoc) => {
    const data = workshopDoc.data() || {};
    workshopInfo.set(workshopDoc.id, { title: data.workshop_title || "Untitled Workshop", startDate: data.workshop_start_date });
  });

  const workshopsApplied = new Set();
  workshopAppliedSnap.docs.forEach((appliedDoc) => {
    const workshopRef = appliedDoc.ref.parent?.parent;
    if (workshopRef?.parent?.id !== "workshopsmaster") return;
    const memberId = memberIdOf(appliedDoc);
    workshopsApplied.add(memberId);
    const data = appliedDoc.data() || {};
    const registeredAt = REGISTRATION_DATE_FIELDS.map((field) => toMs(data[field])).find((ms) => ms != null);
    addApplication(memberId, "Workshop", workshopInfo.get(workshopRef.id)?.title || "Untitled Workshop", registeredAt);
  });
  applications.forEach((byType) => Object.values(byType).forEach((list) => list.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))));

  const allocated = new Set();
  allocationsSnap.docs.forEach((allocDoc) => {
    const memberId = allocDoc.data()?.userId;
    if (memberId) allocated.add(memberId);
  });

  return { jobs, projects, tcs, workshops, workshopsApplied, allocated, applications };
}

// `records` come from watchTrackerRecords (trackerCache.js).
export function buildTrackerEngagement(records) {
  const shortlisted = new Set();
  const placed = new Set();
  // last 10 digits, for records without a userId
  const shortlistedPhones = new Set();
  const placedPhones = new Set();
  records.forEach((record) => {
    const status = String(record?.finalStatus || "").trim().toLowerCase();
    if (!record?.userId) {
      const phone = phoneKey(record?.mobileNumber);
      if (phone && SHORTLISTED_OR_LATER.has(status)) shortlistedPhones.add(phone);
      if (phone && JOINED_STATUSES.has(status)) placedPhones.add(phone);
      return;
    }
    if (SHORTLISTED_OR_LATER.has(status)) shortlisted.add(record.userId);
    if (JOINED_STATUSES.has(status)) placed.add(record.userId);
  });
  return { shortlisted, placed, shortlistedPhones, placedPhones };
}

export const loadFirestoreEngagement = cached(fetchFirestoreEngagement);
