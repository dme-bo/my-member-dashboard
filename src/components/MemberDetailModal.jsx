// src/components/MemberDetailModal.jsx
import { useState, useEffect, useMemo } from "react";
import {
  collection,
  collectionGroup,
  db,
  addDoc,
  getDoc,
  getDocs,
  doc,
  query,
  select,
  orderBy,
  serverTimestamp,
  updateDoc,
  deleteDoc,
  Timestamp,
  where,
} from "../firestoreClient";
import { normalizeMemberRecord, getMemberName, getMemberPhone, getMemberEmail, getMemberCategory, parseMemberDate } from "../utils/memberFields";
import { loadClientsJoined, clientWorkRatingsFor, phoneKey } from "../utils/clientsJoined";
import { loadCandidateStatusRecords } from "../utils/applicationCache";
import PlacementFeedbackModal from "./PlacementFeedbackModal";
import RecordPager from "./RecordPager";
import MemberSearchSelect from "./MemberSearchSelect";
import SkeletonLoader from "./SkeletonLoader";
import { formatDateDDMMMYYYY, formatDateText, formatDateTimeDDMMMYYYY } from "../utils/dateFormat";

// Projects run by TCS are filed under projectsmaster like any other project,
// but applicants should see them as a TCS application, not a generic one —
// same company string used for this split in RequirementsPage/NewsLetterPage.
const TCS_COMPANY_NAME = "Tata Consultancy Services Pvt Ltd";

// Color coding for the recruitment-tracker's finalStatus — same bucketing
// RecruitmentPage uses, since the exact set of status strings isn't fixed.
const getFinalStatusColors = (status) => {
  const normalized = String(status || "").toLowerCase();
  if (!normalized) return { backgroundColor: "#f1f5f9", color: "#475569" };
  if (/(backout|reject|fail|drop)/.test(normalized)) return { backgroundColor: "#fee2e2", color: "#991b1b" };
  if (/(select|offer|join|hire)/.test(normalized)) return { backgroundColor: "#d1fae5", color: "#065f46" };
  return { backgroundColor: "#e6eeb0", color: "#4a5a12" };
};

// Recruitment tracker final statuses that count as shortlisted (or further
// along) and as placed/joined, for the BO Journey summary.
const SHORTLISTED_OR_LATER = new Set(["shortlisted", "selected", "ol received", "ol accepted", "ol not received", "joined", "not joined", "left"]);
const JOINED_STATUSES = new Set(["joined", "left"]); // "Left" = had joined, then left

const REFERRER_TYPES = { member: "bo_member", employee: "bo_employee" };

const RATING_TYPES = {
  workRelated: "work_related",
  boEmployee: "bo_employee",
  referrer: "referrer",
  notRated: "not_rated",
};

const BO_CHECKLIST_ITEMS = [
  "Clear communication",
  "On-time follow-up",
  "Requirement understanding",
  "Professional behaviour",
  "Ownership and support",
];

const createEmptyBoChecklist = () =>
  BO_CHECKLIST_ITEMS.reduce((acc, item) => {
    acc[item] = false;
    return acc;
  }, {});

const getRatingTypeLabel = (ratingType) => {
  switch (ratingType) {
    case RATING_TYPES.workRelated:
      return "Work Related";
    case RATING_TYPES.boEmployee:
      return "BO Employee";
    case RATING_TYPES.referrer:
      return "Referrer";
    default:
      return "Not Rated Yet";
  }
};

export default function MemberDetailModal({ member, memberRecords = [], onClose, onOpenTag, onOpenPartner, initialTab = "personal", onTabChange, pager }) {
  const [activeTab, setActiveTabState] = useState(initialTab);
  // Remember the tab in the parent so moving to the next/previous member keeps it.
  const setActiveTab = (tabId) => {
    setActiveTabState(tabId);
    onTabChange?.(tabId);
  };
  const [newNotesList, setNewNotesList] = useState([]);
  const [ratingDraft, setRatingDraft] = useState(null);
  const [savedNotes, setSavedNotes] = useState([]);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState({ show: false, message: "", type: "success" });

  // State for BO Journey employment status

  // BO Journey — applications to jobs/projects/workshops (TCS-run projects are
  // split out of appliedProjects and shown as their own "TCS Application" list)
  const [appliedJobs, setAppliedJobs] = useState([]);
  const [appliedProjects, setAppliedProjects] = useState([]);
  const [appliedTcs, setAppliedTcs] = useState([]);
  const [appliedWorkshops, setAppliedWorkshops] = useState([]);
  const [attendedWorkshopIds, setAttendedWorkshopIds] = useState(() => new Set());
  // workshops marked present that the member did not register for (added by hand)
  const [attendedExtras, setAttendedExtras] = useState([]);
  // feedback this member submitted for workshops (workshopsmaster/{id}/feedback/{userId})
  const [workshopFeedback, setWorkshopFeedback] = useState([]);
  // which Journey Summary items are expanded to show their details
  const [openJourneyItems, setOpenJourneyItems] = useState(() => new Set());
  const [applicationsLoading, setApplicationsLoading] = useState(false);

  // BO Journey — allocations from the "allocations" collection (jobId there
  // can point at either a jobsmaster or a projectsmaster doc) plus live
  // application stage/status per job, matched via /api/candidate-status.
  const [memberAllocations, setMemberAllocations] = useState([]);
  const [allocationsLoading, setAllocationsLoading] = useState(false);
  const [trackerLoading, setTrackerLoading] = useState(false);
  // placed member's feedback per tracker application (users/{id}/placement_feedback)
  const [placementFeedback, setPlacementFeedback] = useState(() => new Map());
  const [feedbackPlacement, setFeedbackPlacement] = useState(null); // placement whose form is open
  const [jobApplicationStatus, setJobApplicationStatus] = useState({ byJobId: new Map(), fallback: null, records: [] });

  // BO employees — used to populate the "Logged By" / "Rated By" dropdowns
  const [boEmployees, setBoEmployees] = useState([]);
  const [boEmployeesLoadFailed, setBoEmployeesLoadFailed] = useState(false);

  // Edit/delete state — Interaction Notes history
  const [editingNoteId, setEditingNoteId] = useState(null);
  const [editNoteDraft, setEditNoteDraft] = useState(null);
  const [confirmDeleteNoteId, setConfirmDeleteNoteId] = useState(null);

  // Edit/delete state — Rating history
  const [editingRatingId, setEditingRatingId] = useState(null);
  const [editRatingDraft, setEditRatingDraft] = useState(null);
  const [confirmDeleteRatingId, setConfirmDeleteRatingId] = useState(null);

  const normalizedMember = normalizeMemberRecord(member);
  // Tags (stored in the member's skills field), shown in the footer: first 3, then See more.
  const memberTags = [...new Set((Array.isArray(normalizedMember.skills) ? normalizedMember.skills : []).map((tag) => String(tag).trim()).filter(Boolean))];
  const [showAllTags, setShowAllTags] = useState(false);
  const fullName = getMemberName(normalizedMember) || "N/A";
  const userId = normalizedMember.id || normalizedMember.uid || normalizedMember.member_id;
  const phoneNumber = getMemberPhone(normalizedMember);

  // Work-related rating comes only from the client portal (/api/clients-joined):
  // one row per client project the member joined, with the client's rating.
  const [clientWork, setClientWork] = useState({ loading: true, error: false, data: null });
  useEffect(() => {
    let cancelled = false;
    loadClientsJoined()
      .then((data) => { if (!cancelled) setClientWork({ loading: false, error: false, data }); })
      .catch((error) => {
        console.error("Error loading client work ratings:", error);
        if (!cancelled) setClientWork({ loading: false, error: true, data: null });
      });
    return () => { cancelled = true; };
  }, []);
  const clientWorkRatings = clientWork.data
    ? clientWorkRatingsFor({ id: member?.id || userId, phone_number: phoneNumber }, clientWork.data)
    : [];
  const memberEmail = getMemberEmail(normalizedMember);

  const tabs = [
    { id: "personal", label: "Personal Info" },
    { id: "education", label: "Education" },
    { id: "service", label: "Service Record" },
    { id: "experience", label: "Experience" },
    { id: "bojourney", label: "BO Journey" },
    { id: "job", label: "Job Preferences" },
    { id: "documents", label: "Documents" },
    { id: "interaction", label: "Interaction & Notes" },
    { id: "rating", label: "Rating" },
  ];

  // Rating shown in the header, in order of priority:
  //   1. Blacklisted (see isBlacklisted below)
  //   2. the client's Work Related rating from the project portal (average if several)
  //   3. otherwise the average of the BO employee and referrer ratings
  // No default: a member has no rating until someone rates them.
  const clientStars = clientWorkRatings
    .map((entry) => (entry.rating && !entry.rating.blacklisted ? Number(entry.rating.stars) : 0))
    .filter((stars) => stars > 0);
  const givenStars = clientStars.length
    ? clientStars
    : savedNotes
        .map((note) =>
          note.blacklisted ? 0 // a blacklisted rating never counts towards the average
            : note.ratingType === RATING_TYPES.boEmployee ? Number(note.boRating)
            : note.ratingType === RATING_TYPES.referrer ? Number(note.referrerRating)
            : 0
        )
        .filter((stars) => stars > 0);
  const ratingSource = clientStars.length ? "Work related" : givenStars.length ? "BO member / referrer" : "";
  const averageRating = givenStars.length ? givenStars.reduce((sum, stars) => sum + stars, 0) / givenStars.length : 0;
  const rating = Math.round(averageRating); // whole stars to light up
  // Logged as "Blacklisted" on the Interactions page: shown instead of the stars.
  // ...or blacklisted by a client on the project portal (Work Related Rating).
  const isBlacklisted =
    savedNotes.some((note) => note.category === "Blacklisted") ||
    clientWorkRatings.some((entry) => entry.rating?.blacklisted);
  const ratingLabel = averageRating ? `${Number.isInteger(averageRating) ? averageRating : averageRating.toFixed(1)}/5` : "No rating yet";

  const noteEntries = savedNotes.filter((note) => note.entryType !== "rating");
  // Manually entered "Work Related" ratings are no longer shown — work ratings
  // now come from the client portal (see clientWorkRatings). The old entries stay in Firestore.
  const ratingEntries = savedNotes.filter((note) => note.entryType === "rating" && note.ratingType !== RATING_TYPES.workRelated);

  const renderStars = () => {
    if (isBlacklisted) {
      return (
        <div
          title="This member is logged as Blacklisted on the Interactions page"
          style={{
            display: "flex", alignItems: "center", gap: "8px", padding: "8px 14px", borderRadius: "10px",
            backgroundColor: "#dc2626", border: "1px solid #b91c1c", color: "#fff",
            boxShadow: "0 10px 24px rgba(15, 23, 42, 0.14)", fontWeight: 800, fontSize: "13px",
            letterSpacing: "0.06em", textTransform: "uppercase",
          }}
        >
          <span aria-hidden="true">⛔</span> Blacklisted
        </div>
      );
    }
    return (
      <div
        style={{
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          gap: "10px",
          padding: "8px 12px",
          borderRadius: "14px",
          backgroundColor: "rgba(255,255,255,0.14)",
          border: "1px solid rgba(255,255,255,0.18)",
          boxShadow: "0 10px 24px rgba(15, 23, 42, 0.14)",
          flexWrap: "wrap",
        }}
      >
        <span style={{ fontSize: "11px", fontWeight: "700", letterSpacing: "0.04em", textTransform: "uppercase", color: "rgba(255,255,255,0.95)" }}>
          Rating
        </span>
        {[...Array(5)].map((_, i) => (
          <span
            key={i}
            aria-hidden="true"
            style={{
              color: i < rating ? "#fbbf24" : "rgba(255,255,255,0.35)",
              fontSize: "20px",
              lineHeight: 1,
            }}
          >
            ★
          </span>
        ))}
        <span style={{ fontSize: "12px", fontWeight: "600", opacity: 0.95, color: "rgba(255,255,255,0.95)" }}>
          {ratingLabel}
          {ratingSource && <span style={{ fontWeight: 500, opacity: 0.85 }}> · {ratingSource}</span>}
        </span>
      </div>
    );
  };

  const renderRatingStars = (stars, size = 18) => (
    <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
      {[...Array(5)].map((_, index) => (
        <span
          key={index}
          aria-hidden="true"
          style={{
            color: index < stars ? "#f59e0b" : "#d1d5db",
            fontSize: `${size}px`,
            lineHeight: 1,
          }}
        >
          ★
        </span>
      ))}
    </div>
  );

  // Clickable variant of renderRatingStars, used when editing a saved rating
  // in place (the history table's own "Edit" row), since that view needs stars
  // the reviewer can change rather than just display.
  const renderEditableStars = (stars, onChange, size = 18) => (
    <div style={{ display: "flex", gap: "4px", alignItems: "center", flexWrap: "wrap" }}>
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          onClick={() => onChange(star)}
          style={{ border: "none", background: "transparent", cursor: "pointer", padding: 0, lineHeight: 1 }}
          title={`${star} star${star > 1 ? "s" : ""}`}
        >
          <span aria-hidden="true" style={{ color: star <= Number(stars) ? "#f59e0b" : "#d1d5db", fontSize: `${size}px` }}>
            ★
          </span>
        </button>
      ))}
    </div>
  );

  const createNewNote = () => ({
    id: Date.now() + Math.random(),
    contactPerson: fullName,
    notes: "",
    nextAction: "",
    followUpDate: "",
    loggedBy: "",
  });

  const createNewRating = () => ({
    id: Date.now() + Math.random(),
    contactPerson: fullName,
    ratingType: RATING_TYPES.boEmployee,
    ratedBy: "",
    workRating: 0,
    boRating: 0,
    boRemarks: "",
    referrerRating: 0,
    referrerRemarks: "",
    referrerType: "",
    referrerName: "",
    referrerMemberId: "",
    referrerSearch: "",
    blacklisted: false,
  });



  // Inverse of the above, for pre-filling a <input type="date"> when editing
  // a saved interaction — uses local getters so it round-trips the same
  // calendar day that Timestamp.fromDate(new Date(value + "T00:00:00")) wrote.
  const timestampToInputDate = (dateInput) => {
    const date = parseMemberDate(dateInput);
    if (!date) return "";
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  // Toast function
  const showToast = (message, type = "success") => {
    setToast({ show: true, message, type });
    setTimeout(() => {
      setToast({ show: false, message: "", type: "success" });
    }, 4000);
  };

  // Load saved interactions (also drives the header rating badge, so fetch regardless of tab)
  useEffect(() => {
    if (!userId) return;

    const fetchSavedNotes = async () => {
      setLoading(true);
      try {
        const interactionsRef = collection(db, "users", userId, "interactions");
        const q = query(interactionsRef, orderBy("createdAt", "desc"));
        const snapshot = await getDocs(q);

        const loaded = snapshot.docs.map((doc) => {
          const data = doc.data();

            const followUpDateStr = data.followUpDate
              ? formatDateDDMMMYYYY(data.followUpDate)
              : "-";

          const interactionDate = data.createdAt
            ? formatDateDDMMMYYYY(data.createdAt)
            : "Unknown";

          return {
            id: doc.id,
            date: interactionDate,
            contactPerson: data.contactPerson || fullName,
            notes: data.notes || "-",
            nextAction: data.nextAction || "-",
            followUpDate: followUpDateStr,
            followUpDateRaw: data.followUpDate || null,
            loggedBy: data.loggedBy || "-",
            entryType: data.entryType || "note",
            category: data.category || "",
            blacklisted: data.blacklisted === true || (data.entryType === "rating" && data.category === "Blacklisted"),
            ratingType: data.ratingType || RATING_TYPES.notRated,
            ratedBy: data.ratedBy || "-",
            workRating: Number(data.workRating) || 0,
            boRating: Number(data.boRating) || 0,
            boRemarks: data.boRemarks || "-",
            referrerRating: Number(data.referrerRating) || 0,
            referrerRemarks: data.referrerRemarks || "-",
            referrerName: data.referrerName || "-",
            referrerType: data.referrerType || "",
            referrerMemberId: data.referrerMemberId || "",
          };
        });

        setSavedNotes(loaded);
      } catch (error) {
        console.error("Error loading interaction history:", error);
        showToast("Failed to load interaction history.", "error");
      } finally {
        setLoading(false);
      }
    };

    fetchSavedNotes();
  }, [userId, fullName]);


  // BO Journey — applications submitted to jobsmaster/projectsmaster/workshopsmaster.
  // Projects run by TCS (project_company === TCS_COMPANY_NAME) are pulled out of
  // appliedProjects and surfaced as their own TCS application list instead, matching
  // how Requirements/Temp Staffing already treat TCS-run projects.
  useEffect(() => {
    if (activeTab !== "bojourney" || !userId) return;

    const loadApplications = async () => {
      setApplicationsLoading(true);
      try {
        const [jobsAppliedSnap, projectsAppliedSnap, workshopApplicantsSnap] = await Promise.all([
          getDocs(collection(db, "users", userId, "jobs_applied")),
          getDocs(collection(db, "users", userId, "projects_applied")),
          getDocs(query(collectionGroup(db, "workshop_users_applied"), select("user_id", "uid", "userId"))),
        ]);

        const jobs = await Promise.all(
          jobsAppliedSnap.docs.map(async (appliedDoc) => {
            const jobSnap = await getDoc(doc(db, "jobsmaster", appliedDoc.id));
            const jobData = jobSnap.exists() ? jobSnap.data() : {};
            return {
              id: appliedDoc.id,
              title: jobData.job_title || "Untitled Job",
              company: jobData.job_company || "—",
              status: jobData.job_status || "—",
              appliedAt: appliedDoc.data().applied_at || null,
            };
          })
        );

        const resolvedProjects = await Promise.all(
          projectsAppliedSnap.docs.map(async (appliedDoc) => {
            const projectSnap = await getDoc(doc(db, "projectsmaster", appliedDoc.id));
            const projectData = projectSnap.exists() ? projectSnap.data() : {};
            const isTcs = String(projectData.project_company || "").trim() === TCS_COMPANY_NAME;
            return {
              id: appliedDoc.id,
              title: projectData.project_title || "Untitled Project",
              company: projectData.project_company || "—",
              status: projectData.project_status || "—",
              appliedAt: appliedDoc.data().applied_at || null,
              isTcs,
            };
          })
        );

        // Fetched unfiltered (not via where()) and matched client-side — same
        // approach RequirementsPage/TrainingPage already use for this subcollection,
        // since the applicant's id can land in any of a few differently-named fields.
        const myWorkshopDocs = workshopApplicantsSnap.docs.filter((d) => {
          const data = d.data() || {};
          const uid = data.user_id || data.uid || data.userId || d.id;
          return uid === userId;
        });

        const workshops = await Promise.all(
          myWorkshopDocs.map(async (appliedDoc) => {
            const workshopId = appliedDoc.ref.parent?.parent?.id;
            const workshopSnap = workshopId ? await getDoc(doc(db, "workshopsmaster", workshopId)) : null;
            const workshopData = workshopSnap?.exists() ? workshopSnap.data() : {};
            return {
              id: workshopId || appliedDoc.id,
              title: workshopData.workshop_title || "Untitled Workshop",
              organizer: workshopData.workshop_organizer || "—",
              date: workshopData.workshop_start_date || "—",
              status: workshopData.workshop_status || "—",
            };
          })
        );

        // Attended = marked Present in the Workshop window, or in the app's
        // attendance list and not overridden to Absent there (same rule as
        // the Trainees tab).
        const attended = new Set();
        const sessionInfo = new Map(); // workshop/session id -> { title, date, organizer }
        try {
          const appliedWorkshopIds = [...new Set(myWorkshopDocs.map((d) => d.ref.parent?.parent?.id).filter(Boolean))];
          const [sessionsSnap, ...attendanceSnaps] = await Promise.all([
            getDocs(collection(db, "trainingsessions")),
            ...appliedWorkshopIds.map((workshopId) => getDocs(collection(db, "workshopsmaster", workshopId, "attendance"))),
          ]);
          const inAttendanceList = new Set();
          attendanceSnaps.forEach((snap, index) => {
            const isMe = snap.docs.some((d) => {
              const data = d.data() || {};
              return (data.user_id || data.uid || data.userId || d.id) === userId;
            });
            if (isMe) inAttendanceList.add(appliedWorkshopIds[index]);
          });
          const handMarked = new Map(); // workshop/session id -> "present" | "absent"
          sessionsSnap.docs.forEach((sessionDoc) => {
            const session = sessionDoc.data() || {};
            const status = session.attendance?.[userId]?.status;
            const key = session.workshopId || sessionDoc.id;
            sessionInfo.set(key, { title: session.topic || "Workshop", date: session.date || "", organizer: session.trainer || "" });
            if (status) handMarked.set(key, status);
          });
          inAttendanceList.forEach((id) => { if (handMarked.get(id) !== "absent") attended.add(id); });
          handMarked.forEach((status, id) => { if (status === "present") attended.add(id); });
        } catch (error) {
          console.error("Error loading workshop attendance:", error);
        }

        setAppliedJobs(jobs);
        setAppliedProjects(resolvedProjects.filter((p) => !p.isTcs));
        setAppliedTcs(resolvedProjects.filter((p) => p.isTcs));
        setAppliedWorkshops(workshops);
        setAttendedWorkshopIds(attended);
        const appliedIds = new Set(workshops.map((w) => w.id));
        // Workshop feedback the member submitted in the member app.
        try {
          const feedbackSnap = await getDocs(collectionGroup(db, "feedback"));
          const mine = feedbackSnap.docs.filter((d) => {
            if (d.ref.parent?.parent?.parent?.id !== "workshopsmaster") return false;
            const refPath = d.data()?.user_doc_ref?.path || "";
            return (refPath ? refPath.split("/").pop() : d.id) === userId;
          });
          const titles = new Map(workshops.map((w) => [w.id, w]));
          const entries = await Promise.all(
            mine.map(async (d) => {
              const data = d.data() || {};
              const workshopId = d.ref.parent.parent.id;
              let info = titles.get(workshopId);
              if (!info) {
                const ws = await getDoc(doc(db, "workshopsmaster", workshopId)).catch(() => null);
                const wd = ws?.exists() ? ws.data() : {};
                info = { title: wd.workshop_title || "Workshop", date: wd.workshop_start_date || "" };
              }
              return {
                id: workshopId,
                title: info.title,
                date: info.date,
                overall: Number(data.overall_rating) || 0,
                relevance: Number(data.topic_relevance) || 0,
                clarity: Number(data.topic_clarity) || 0,
                engagement: Number(data.session_engagement) || 0,
                durationAppropriate: data.duration_appropriate,
                comments: String(data.comments || "").trim(),
                submittedAt: data.submitted_at || null,
              };
            })
          );
          setWorkshopFeedback(entries);
        } catch (error) {
          console.error("Error loading workshop feedback:", error);
          setWorkshopFeedback([]);
        }
        setAttendedExtras(
          [...attended].filter((id) => !appliedIds.has(id)).map((id) => ({
            id,
            title: sessionInfo.get(id)?.title || "Workshop",
            organizer: sessionInfo.get(id)?.organizer || "—",
            date: sessionInfo.get(id)?.date || "",
            status: "Added by hand",
          }))
        );
      } catch (error) {
        console.error("Error loading BO journey applications:", error);
      } finally {
        setApplicationsLoading(false);
      }
    };

    loadApplications();
  }, [activeTab, userId]);

  // BO Journey — allocations (the "allocations" collection's jobId can point at
  // either a jobsmaster or a projectsmaster doc, so both are checked) plus each
  // applied job's live stage/status from the same external recruitment tracker
  // RecruitmentPage uses, matched by (userId, jobId) with a userId-only fallback.
  // Tracker records without a userId are matched by mobile number.
  useEffect(() => {
    if (activeTab !== "bojourney" || !userId) return;

    const loadAllocationsAndStatus = async () => {
      setAllocationsLoading(true);
      setTrackerLoading(true);
      const trackerPromise = loadCandidateStatusRecords().catch((error) => {
        console.error("Error fetching external candidate status:", error);
        return null;
      });
      try {
        const allocationsSnap = await getDocs(query(collection(db, "allocations"), where("userId", "==", userId)));

        const allocations = await Promise.all(
          allocationsSnap.docs.map(async (allocDoc) => {
            const allocData = allocDoc.data();
            const reqId = allocData.jobId;
            const [jobSnap, projectSnap] = await Promise.all([
              reqId ? getDoc(doc(db, "jobsmaster", reqId)) : Promise.resolve(null),
              reqId ? getDoc(doc(db, "projectsmaster", reqId)) : Promise.resolve(null),
            ]);

            let title = "Unknown Requirement";
            let company = "—";
            let type = "Job";
            if (jobSnap?.exists()) {
              const jobData = jobSnap.data();
              title = jobData.job_title || title;
              company = jobData.job_company || company;
              type = "Job";
            } else if (projectSnap?.exists()) {
              const projectData = projectSnap.data();
              title = projectData.project_title || title;
              company = projectData.project_company || company;
              type = String(projectData.project_company || "").trim() === TCS_COMPANY_NAME ? "TCS" : "Project";
            }

            return {
              id: allocDoc.id,
              title,
              company,
              type,
              city: allocData.city || "—",
              allocatedAt: allocData.allocatedAt || null,
            };
          })
        );
        setMemberAllocations(allocations);
      } catch (error) {
        console.error("Error loading BO journey allocations:", error);
      } finally {
        setAllocationsLoading(false);
      }

      try {
        const candidates = await trackerPromise;
        const byJobId = new Map();
        let fallback = null;
        let records = [];
        if (candidates) {
          const memberPhone = phoneKey(phoneNumber);
          records = candidates.filter((record) =>
            record?.userId ? record.userId === userId : memberPhone && phoneKey(record?.mobileNumber) === memberPhone
          );
          records.forEach((record) => {
            if (record.jobId) byJobId.set(record.jobId, record);
            else fallback = fallback || record;
          });
        }
        // Name each tracker record's requirement (job or project) for the details lists.
        const requirementInfo = new Map();
        await Promise.all(
          [...new Set(records.map((record) => record.jobId).filter(Boolean))].map((reqId) =>
            (async () => {
              const [jobSnap, projectSnap] = await Promise.all([
                getDoc(doc(db, "jobsmaster", reqId)),
                getDoc(doc(db, "projectsmaster", reqId)),
              ]);
              if (jobSnap.exists()) {
                const d = jobSnap.data();
                requirementInfo.set(reqId, { title: d.job_title, company: d.job_company, type: "Job" });
              } else if (projectSnap.exists()) {
                const d = projectSnap.data();
                requirementInfo.set(reqId, {
                  title: d.project_title,
                  company: d.project_company,
                  type: String(d.project_company || "").trim() === TCS_COMPANY_NAME ? "TCS" : "Project",
                });
              }
            })().catch(() => {})
          )
        );
        records = records.map((record) => ({
          ...record,
          ...(requirementInfo.get(record.jobId) || { title: record.profileName, company: record.clientName }),
        }));
        setJobApplicationStatus({ byJobId, fallback, records });
      } catch (error) {
        console.error("Error loading BO journey tracker status:", error);
      } finally {
        setTrackerLoading(false);
      }
    };

    loadAllocationsAndStatus();
  }, [activeTab, userId, phoneNumber]);

  useEffect(() => {
    if (activeTab !== "bojourney" || !userId) return undefined;
    let cancelled = false;
    getDocs(collection(db, "users", userId, "placement_feedback"))
      .then((snapshot) => {
        if (!cancelled) setPlacementFeedback(new Map(snapshot.docs.map((d) => [d.id, { id: d.id, ...d.data() }])));
      })
      .catch((error) => console.error("Error loading placement feedback:", error));
    return () => { cancelled = true; };
  }, [activeTab, userId]);

  // Seed the rating form as soon as the Rating tab is opened
  useEffect(() => {
    if (activeTab === "rating" && !ratingDraft) {
      setRatingDraft(createNewRating());
    }
  }, [activeTab]);

  // Load the BO employee directory once, for the "Logged By" / "Rated By" fields.
  // The directory is a convenience (autocomplete) — if it fails to load (e.g. the
  // upstream HR API rejects the configured key), staff must still be able to type
  // a name by hand rather than being left with an unusable empty dropdown.
  useEffect(() => {
    const loadBoEmployees = async () => {
      try {
        const response = await fetch("/api/hr-employees");
        if (!response.ok) {
          setBoEmployeesLoadFailed(true);
          return;
        }
        const data = await response.json();
        setBoEmployees(Array.isArray(data.employees) ? data.employees : []);
      } catch (error) {
        console.error("Error loading BO employees:", error);
        setBoEmployeesLoadFailed(true);
      }
    };
    void loadBoEmployees();
  }, []);

  const boEmployeeOptions = boEmployees
    .map((employee) => `${employee.name}${employee.name && employee.email ? " - " : ""}${employee.email}`)
    .filter(Boolean);

  // Referrer Name: a BO Member (picked from the users collection) or a BO
  // Employee (picked from the HR directory, name only).
  const employeeNames = useMemo(
    () => [...new Set(boEmployees.map((employee) => String(employee.name || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [boEmployees]
  );
  const memberNameOptions = useMemo(() => {
    const seen = new Set();
    const options = [];
    memberRecords.forEach((record) => {
      if (record.hasDisplayName === false) return;
      const name = getMemberName(record);
      if (!name || name === "No Name") return;
      const phone = getMemberPhone(record) || "";
      const label = phone ? `${name} — ${phone}` : name;
      if (seen.has(label)) return;
      seen.add(label);
      options.push({ id: record.id, name, phone, label });
    });
    return options.sort((a, b) => a.name.localeCompare(b.name));
  }, [memberRecords]);
  const memberNameSet = useMemo(() => new Set(memberNameOptions.map((option) => option.name.toLowerCase())), [memberNameOptions]);
  const memberOptionById = useMemo(() => new Map(memberNameOptions.map((option) => [option.id, option])), [memberNameOptions]);

  // An error message when the referrer is not picked from the right list.
  const checkReferrer = (draft) => {
    const name = String(draft.referrerName || "").trim();
    if (!draft.referrerType) return "Choose whether the referrer is a BO Member or a BO Employee.";
    if (!name) {
      return draft.referrerType === REFERRER_TYPES.member && String(draft.referrerSearch || "").trim()
        ? "Pick the referrer from the members list (click a name in the suggestions)."
        : "Select the referrer name.";
    }
    if (draft.referrerType === REFERRER_TYPES.member && memberNameSet.size && !memberNameSet.has(name.toLowerCase())) {
      return "Pick the referrer from the members list.";
    }
    if (draft.referrerType === REFERRER_TYPES.employee && employeeNames.length && !employeeNames.includes(name)) {
      return "Pick the referrer from the BO employee list.";
    }
    return "";
  };

  const renderReferrerPicker = (draft, update, compact = false) => {
    const pad = compact ? "8px" : "12px";
    const border = compact ? "1px solid #99f6e0" : "1px solid #cbd5e1";
    const chooseType = (type) => {
      if (draft.referrerType === type) return;
      update("referrerType", type);
      update("referrerName", "");
      update("referrerMemberId", "");
      update("referrerSearch", "");
    };
    const typeButton = (type, label) => {
      const active = draft.referrerType === type;
      return (
        <button
          type="button"
          onClick={() => chooseType(type)}
          aria-pressed={active}
          style={{
            padding: compact ? "5px 10px" : "8px 16px",
            borderRadius: "8px",
            border: active ? "1px solid #c2d45e" : "1px solid #cbd5e1",
            background: active ? "#c2d45e" : "#fff",
            color: active ? "#243014" : "#334155",
            fontWeight: 600,
            fontSize: compact ? "12px" : "13px",
            cursor: "pointer",
          }}
        >
          {label}
        </button>
      );
    };
    // keep an older saved name visible even if it is no longer in the HR list
    const employeeOptions = draft.referrerName && !employeeNames.includes(draft.referrerName)
      ? [draft.referrerName, ...employeeNames]
      : employeeNames;
    const clearPick = () => {
      update("referrerName", "");
      update("referrerMemberId", "");
      update("referrerSearch", "");
    };
    // Green ✓ card shown once a referrer is picked (BO Member or BO Employee).
    const selectedCard = (subtitle) => (
      <div
        role="status"
        aria-label={`Selected referrer: ${draft.referrerName}`}
        style={{
          display: "flex", alignItems: "center", gap: "10px", padding: compact ? "6px 8px" : "10px 12px",
          borderRadius: compact ? "6px" : "8px", border: "1px solid #86efac", background: "#f0fdf4",
        }}
      >
        <span aria-hidden="true" style={{
          flex: "0 0 auto", width: compact ? "18px" : "22px", height: compact ? "18px" : "22px", borderRadius: "50%",
          background: "#16a34a", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center",
          fontSize: compact ? "11px" : "13px", fontWeight: 700,
        }}>✓</span>
        <span style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
          <span style={{ fontWeight: 700, color: "#14532d", fontSize: compact ? "12px" : "14px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {draft.referrerName}
          </span>
          {subtitle && <span style={{ fontSize: compact ? "11px" : "12px", color: "#166534" }}>{subtitle}</span>}
        </span>
        <button
          type="button"
          onClick={clearPick}
          style={{
            flex: "0 0 auto", border: "1px solid #86efac", background: "#fff", color: "#166534", borderRadius: "6px",
            padding: compact ? "3px 8px" : "5px 12px", fontSize: compact ? "11px" : "12px", fontWeight: 600, cursor: "pointer",
          }}
        >
          Change
        </button>
      </div>
    );
    const fieldLabel = (text) => (
      <div style={{ fontSize: compact ? "11.5px" : "13px", color: "#6b7280", marginBottom: compact ? "4px" : "6px" }}>{text}</div>
    );
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: compact ? "8px" : "14px" }}>
        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          {typeButton(REFERRER_TYPES.member, "BO Member")}
          {typeButton(REFERRER_TYPES.employee, "BO Employee")}
        </div>
        {draft.referrerType === REFERRER_TYPES.member && (
          <div>
            {fieldLabel("Referrer Name")}
            {draft.referrerName ? (
              selectedCard(memberOptionById.get(draft.referrerMemberId)?.phone ? `BO Member · ${memberOptionById.get(draft.referrerMemberId).phone}` : "BO Member")
            ) : (
              <MemberSearchSelect
                options={memberNameOptions}
                compact={compact}
                ariaLabel="Referrer (BO member)"
                placeholder="Search member name or phone…"
                onPick={(picked) => {
                  update("referrerName", picked.name);
                  update("referrerMemberId", picked.id);
                  update("referrerSearch", "");
                }}
              />
            )}
          </div>
        )}
        {draft.referrerType === REFERRER_TYPES.employee && (
          <div>
            {fieldLabel("Referrer Name")}
            {draft.referrerName ? (
              selectedCard("BO Employee")
            ) : (
              <select
                value={draft.referrerName}
                onChange={(e) => update("referrerName", e.target.value)}
                aria-label="Referrer (BO employee)"
                style={{ width: "100%", padding: pad, borderRadius: compact ? "6px" : "8px", border, background: "#fff", boxSizing: "border-box" }}
              >
                <option value="">
                  {employeeNames.length ? "Select BO employee" : boEmployeesLoadFailed ? "Employee list unavailable" : "Loading employees..."}
                </option>
                {employeeOptions.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            )}
          </div>
        )}
      </div>
    );
  };

  // "Logged By" is a free-text field backed by a datalist of "Name - email" options,
  // so a selection carries the email inline; a hand-typed name doesn't. Resolve either
  // shape back to a real address so we know who to notify/remind.
  const resolveEmployeeEmail = (loggedByValue) => {
    const raw = String(loggedByValue || "").trim();
    if (!raw) return null;

    const inlineEmailMatch = raw.match(/[^\s]+@[^\s]+\.[^\s]+/);
    if (inlineEmailMatch) return inlineEmailMatch[0];

    const namePart = raw.split(" - ")[0].trim().toLowerCase();
    const matchedEmployee = boEmployees.find(
      (employee) => employee.name && employee.name.trim().toLowerCase() === namePart
    );
    return matchedEmployee?.email || null;
  };

  const sendInteractionEmail = async ({ to, note }) => {
    if (!to) return;
    try {
      await fetch("/api/send-allocation-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to,
          subject: `New Interaction Logged for ${fullName}`,
          heading: "New Interaction Logged",
          subheading: fullName,
          accentColor: "#c2d45e",
          fields: [
            { label: "Member", value: fullName },
            { label: "Notes", value: note.notes.trim() || "-" },
            { label: "Next Action", value: note.nextAction.trim() || "-" },
            { label: "Follow-up Date", value: note.followUpDate ? formatDateDDMMMYYYY(note.followUpDate) : "-" },
          ],
          footerNote: "Brisk Olive Dashboard",
        }),
      });
    } catch (error) {
      console.error("Error sending interaction email:", error);
    }
  };

  const addNewNote = () => {
    setNewNotesList([...newNotesList, createNewNote()]);
  };

  const updateRatingDraft = (field, value) => {
    setRatingDraft((current) => ({ ...current, [field]: value }));
  };

  const updateNewNote = (id, field, value) => {
    setNewNotesList(
      newNotesList.map((note) =>
        note.id === id ? { ...note, [field]: value } : note
      )
    );
  };

  const deleteNewNote = (id) => {
    setNewNotesList(newNotesList.filter((note) => note.id !== id));
  };

  const refreshInteractionHistory = async (interactionsRef) => {
    const snapshot = await getDocs(query(interactionsRef, orderBy("createdAt", "desc")));
    const updated = snapshot.docs.map((doc) => {
      const data = doc.data();
      const followUpDateStr = data.followUpDate
        ? formatDateDDMMMYYYY(data.followUpDate)
        : "-";

      const interactionDate = data.createdAt
        ? formatDateDDMMMYYYY(data.createdAt)
        : "Unknown";

      return {
        id: doc.id,
        date: interactionDate,
        contactPerson: data.contactPerson || fullName,
        notes: data.notes || "-",
        nextAction: data.nextAction || "-",
        followUpDate: followUpDateStr,
        followUpDateRaw: data.followUpDate || null,
        loggedBy: data.loggedBy || "-",
        entryType: data.entryType || "note",
        category: data.category || "",
        blacklisted: data.blacklisted === true || (data.entryType === "rating" && data.category === "Blacklisted"),
        ratingType: data.ratingType || RATING_TYPES.notRated,
        ratedBy: data.ratedBy || "-",
        workRating: Number(data.workRating) || 0,
        boRating: Number(data.boRating) || 0,
        boRemarks: data.boRemarks || "-",
        referrerRating: Number(data.referrerRating) || 0,
        referrerRemarks: data.referrerRemarks || "-",
        referrerName: data.referrerName || "-",
        referrerType: data.referrerType || "",
        referrerMemberId: data.referrerMemberId || "",
      };
    });
    setSavedNotes(updated);
  };

  const handleSaveAllNotes = async () => {
    const validNotes = newNotesList.filter((note) => note.notes.trim() || note.nextAction.trim() || note.followUpDate);

    if (validNotes.length === 0) {
      showToast("No notes to save.", "error");
      return;
    }

    setLoading(true);
    try {
      const interactionsRef = collection(db, "users", userId, "interactions");

      const savePromises = validNotes.map((note) => {
        const loggedByEmail = resolveEmployeeEmail(note.loggedBy);
        return addDoc(interactionsRef, {
          entryType: "note",
          contactPerson: note.contactPerson,
          contactPhone: phoneNumber || "-",
          contactEmail: memberEmail || "-",
          notes: note.notes.trim(),
          nextAction: note.nextAction.trim(),
          followUpDate: note.followUpDate
            ? Timestamp.fromDate(new Date(note.followUpDate + "T00:00:00"))
            : null,
          loggedBy: String(note.loggedBy || "").trim() || "-",
          loggedByEmail: loggedByEmail || null,
          reminderSent: false,
          createdAt: serverTimestamp(),
          createdBy: "admin",
        });
      });

      await Promise.all(savePromises);

      // Notify whoever is logged as "Logged By" right away — non-blocking, since a
      // failed notification email shouldn't undo an already-saved interaction. The
      // follow-up reminder itself (if a follow-up date was set) is sent later by the
      // /api/send-followup-reminders cron job, using the loggedByEmail saved above.
      validNotes.forEach((note) => {
        const loggedByEmail = resolveEmployeeEmail(note.loggedBy);
        void sendInteractionEmail({ to: loggedByEmail, note });
      });

      showToast("All notes saved successfully!", "success");
      setNewNotesList([]);

      await refreshInteractionHistory(interactionsRef);
    } catch (error) {
      console.error("Error saving notes:", error);
      showToast("Failed to save notes.", "error");
    } finally {
      setLoading(false);
    }
  };

  // Stars chosen for the rating type of a draft (0 = none chosen yet).
  const starsChosen = (draft) => {
    if (draft.ratingType === RATING_TYPES.workRelated) return Number(draft.workRating) || 0;
    if (draft.ratingType === RATING_TYPES.boEmployee) return Number(draft.boRating) || 0;
    if (draft.ratingType === RATING_TYPES.referrer) return Number(draft.referrerRating) || 0;
    return 0;
  };
  const SELECT_STARS_FIRST = "Please select a rating first (click 1 to 5 stars).";
  const ADD_REMARKS_FIRST = "Please add remarks / feedback before saving the rating.";
  // Remarks are required for every rating (BO employee or referrer, blacklisted or not).
  const remarksGiven = (draft) => {
    const text = draft.ratingType === RATING_TYPES.referrer ? draft.referrerRemarks : draft.boRemarks;
    const value = String(text || "").trim();
    return Boolean(value) && value !== "-";
  };

  const handleSaveRating = async () => {
    if (!ratingDraft) return;

    const ratingType = ratingDraft.ratingType || RATING_TYPES.notRated;
    if (!ratingDraft.blacklisted && !starsChosen({ ...ratingDraft, ratingType })) {
      showToast(SELECT_STARS_FIRST, "error");
      return;
    }
    if (!remarksGiven({ ...ratingDraft, ratingType })) {
      showToast(ADD_REMARKS_FIRST, "error");
      return;
    }
    if (ratingType === RATING_TYPES.referrer) {
      const referrerError = checkReferrer(ratingDraft);
      if (referrerError) { showToast(referrerError, "error"); return; }
    }

    setLoading(true);
    try {
      const interactionsRef = collection(db, "users", userId, "interactions");

      await addDoc(interactionsRef, {
        entryType: "rating",
        contactPerson: ratingDraft.contactPerson,
        notes: "-",
        nextAction: "-",
        followUpDate: null,
        ratingType,
        ratedBy: String(ratingDraft.ratedBy || "").trim() || "-",
        workRating: Number(ratingDraft.workRating) || 0,
        boRating: Number(ratingDraft.boRating) || 0,
        boRemarks: String(ratingDraft.boRemarks || "").trim() || "-",
        referrerRating: Number(ratingDraft.referrerRating) || 0,
        referrerRemarks: String(ratingDraft.referrerRemarks || "").trim() || "-",
        referrerName: String(ratingDraft.referrerName || "").trim() || "-",
        referrerType: ratingType === RATING_TYPES.referrer ? ratingDraft.referrerType || "" : "",
        referrerMemberId: ratingType === RATING_TYPES.referrer && ratingDraft.referrerType === REFERRER_TYPES.member ? ratingDraft.referrerMemberId || "" : "",
        // Blacklisted: same "Blacklisted" category the Interactions page uses, so the
        // member shows as Blacklisted in the header, the Member List and its filter.
        blacklisted: !!ratingDraft.blacklisted,
        ...(ratingDraft.blacklisted ? { category: "Blacklisted" } : {}),
        createdAt: serverTimestamp(),
        createdBy: "admin",
      });

      showToast("Rating saved successfully!", "success");
      setRatingDraft(createNewRating());
      await refreshInteractionHistory(interactionsRef);
    } catch (error) {
      console.error("Error saving rating:", error);
      showToast("Failed to save rating.", "error");
    } finally {
      setLoading(false);
    }
  };

  // ---- Interaction Notes: edit & delete ----
  const startEditNote = (note) => {
    setEditingNoteId(note.id);
    setEditNoteDraft({
      notes: note.notes === "-" ? "" : note.notes,
      nextAction: note.nextAction === "-" ? "" : note.nextAction,
      followUpDate: note.followUpDateRaw ? timestampToInputDate(note.followUpDateRaw) : "",
      loggedBy: note.loggedBy === "-" ? "" : note.loggedBy,
    });
    setConfirmDeleteNoteId(null);
  };

  const cancelEditNote = () => {
    setEditingNoteId(null);
    setEditNoteDraft(null);
  };

  const updateEditNoteDraft = (field, value) => {
    setEditNoteDraft((current) => ({ ...current, [field]: value }));
  };

  const saveEditNote = async () => {
    if (!editingNoteId || !editNoteDraft) return;
    setLoading(true);
    try {
      await updateDoc(doc(db, "users", userId, "interactions", editingNoteId), {
        notes: editNoteDraft.notes.trim(),
        nextAction: editNoteDraft.nextAction.trim(),
        followUpDate: editNoteDraft.followUpDate
          ? Timestamp.fromDate(new Date(editNoteDraft.followUpDate + "T00:00:00"))
          : null,
        loggedBy: String(editNoteDraft.loggedBy || "").trim() || "-",
      });
      showToast("Interaction updated successfully!", "success");
      cancelEditNote();
      await refreshInteractionHistory(collection(db, "users", userId, "interactions"));
    } catch (error) {
      console.error("Error updating note:", error);
      showToast("Failed to update interaction.", "error");
    } finally {
      setLoading(false);
    }
  };

  const deleteNoteEntry = async (noteId) => {
    setLoading(true);
    try {
      await deleteDoc(doc(db, "users", userId, "interactions", noteId));
      showToast("Interaction deleted.", "success");
      setConfirmDeleteNoteId(null);
      if (editingNoteId === noteId) cancelEditNote();
      await refreshInteractionHistory(collection(db, "users", userId, "interactions"));
    } catch (error) {
      console.error("Error deleting note:", error);
      showToast("Failed to delete interaction.", "error");
    } finally {
      setLoading(false);
    }
  };

  // ---- Rating history: edit & delete ----
  const startEditRating = (note) => {
    setEditingRatingId(note.id);
    setEditRatingDraft({
      ratingType: note.ratingType,
      ratedBy: note.ratedBy === "-" ? "" : note.ratedBy,
      workRating: Number(note.workRating) || 0,
      boRating: Number(note.boRating) || 0,
      boRemarks: note.boRemarks === "-" ? "" : note.boRemarks,
      referrerRating: Number(note.referrerRating) || 0,
      referrerRemarks: note.referrerRemarks === "-" ? "" : note.referrerRemarks,
      referrerName: note.referrerName === "-" ? "" : note.referrerName,
      referrerType: note.referrerType || "",
      referrerMemberId: note.referrerMemberId || "",
      referrerSearch: "",
      blacklisted: note.blacklisted === true,
    });
    setConfirmDeleteRatingId(null);
  };

  const cancelEditRating = () => {
    setEditingRatingId(null);
    setEditRatingDraft(null);
  };

  const updateEditRatingDraft = (field, value) => {
    setEditRatingDraft((current) => ({ ...current, [field]: value }));
  };

  const saveEditRating = async () => {
    if (!editingRatingId || !editRatingDraft) return;
    if (!editRatingDraft.blacklisted && !starsChosen(editRatingDraft)) {
      showToast(SELECT_STARS_FIRST, "error");
      return;
    }
    if (!remarksGiven(editRatingDraft)) {
      showToast(ADD_REMARKS_FIRST, "error");
      return;
    }
    if (editRatingDraft.ratingType === RATING_TYPES.referrer) {
      const referrerError = checkReferrer(editRatingDraft);
      if (referrerError) { showToast(referrerError, "error"); return; }
    }
    setLoading(true);
    try {
      await updateDoc(doc(db, "users", userId, "interactions", editingRatingId), {
        ratingType: editRatingDraft.ratingType,
        ratedBy: String(editRatingDraft.ratedBy || "").trim() || "-",
        workRating: Number(editRatingDraft.workRating) || 0,
        boRating: Number(editRatingDraft.boRating) || 0,
        boRemarks: String(editRatingDraft.boRemarks || "").trim() || "-",
        referrerRating: Number(editRatingDraft.referrerRating) || 0,
        referrerRemarks: String(editRatingDraft.referrerRemarks || "").trim() || "-",
        referrerName: String(editRatingDraft.referrerName || "").trim() || "-",
        referrerType: editRatingDraft.ratingType === RATING_TYPES.referrer ? editRatingDraft.referrerType || "" : "",
        referrerMemberId: editRatingDraft.ratingType === RATING_TYPES.referrer && editRatingDraft.referrerType === REFERRER_TYPES.member ? editRatingDraft.referrerMemberId || "" : "",
        blacklisted: !!editRatingDraft.blacklisted,
        category: editRatingDraft.blacklisted ? "Blacklisted" : "",
      });
      showToast("Rating updated successfully!", "success");
      cancelEditRating();
      await refreshInteractionHistory(collection(db, "users", userId, "interactions"));
    } catch (error) {
      console.error("Error updating rating:", error);
      showToast("Failed to update rating.", "error");
    } finally {
      setLoading(false);
    }
  };

  const deleteRatingEntry = async (ratingId) => {
    setLoading(true);
    try {
      await deleteDoc(doc(db, "users", userId, "interactions", ratingId));
      showToast("Rating deleted.", "success");
      setConfirmDeleteRatingId(null);
      if (editingRatingId === ratingId) cancelEditRating();
      await refreshInteractionHistory(collection(db, "users", userId, "interactions"));
    } catch (error) {
      console.error("Error deleting rating:", error);
      showToast("Failed to delete rating.", "error");
    } finally {
      setLoading(false);
    }
  };

  // ---------- BO Journey: Journey Summary ----------
  // One line per area. Every count can be clicked to show its details below
  // it; any 0 is shown faded.
  const journeyTrackerRecords = jobApplicationStatus.records || [];
  const finalStatusOf = (record) => String(record?.finalStatus || "").trim().toLowerCase();
  const shortlistedRecords = journeyTrackerRecords.filter((r) => SHORTLISTED_OR_LATER.has(finalStatusOf(r)));
  const rejectedRecords = journeyTrackerRecords.filter((r) => finalStatusOf(r) === "rejected");
  const joinedRecords = journeyTrackerRecords.filter((r) => JOINED_STATUSES.has(finalStatusOf(r)));
  const attendedWorkshopList = [...appliedWorkshops.filter((w) => attendedWorkshopIds.has(w.id)), ...attendedExtras];

  const journeyItemStyle = {
    padding: "10px 14px", borderRadius: "10px", background: "#f8fafc", border: "1px solid #e2e8f0",
    display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "8px", borderBottom: "1px solid #e2e8f0",
  };
  const statusPill = (text, colors) => (
    <span style={{ padding: "2px 10px", borderRadius: "999px", fontSize: "11px", fontWeight: 700, ...colors }}>{text}</span>
  );
  const journeyList = (items, renderItem) =>
    items.length === 0 ? (
      <p style={{ color: "#9ca3af", fontStyle: "italic", fontSize: "13.5px", margin: 0 }}>None.</p>
    ) : (
      <div style={{ display: "flex", flexDirection: "column", gap: "8px", padding: 0, borderBottom: "none" }}>{items.map(renderItem)}</div>
    );
  const feedbackByWorkshop = new Map(workshopFeedback.map((f) => [f.id, f]));
  const starsText = (n) => (n ? `★ ${n}` : "—");
  const feedbackRow = (f) => (
    <div key={f.id} style={{ ...journeyItemStyle, flexDirection: "column", alignItems: "stretch" }}>
      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "8px", padding: 0, borderBottom: "none" }}>
        <div style={{ padding: 0, borderBottom: "none" }}>
          <div style={{ fontWeight: 600, color: "#1f2937" }}>{f.title}</div>
          <div style={{ fontSize: "12.5px", color: "#6b7280" }}>
            {formatDateText(f.date, "—")}{f.submittedAt ? ` · Submitted ${formatDateTimeDDMMMYYYY(f.submittedAt)}` : ""}
          </div>
        </div>
        {statusPill(`Overall ${starsText(f.overall)}`, { backgroundColor: "#fef3c7", color: "#92400e", alignSelf: "flex-start" })}
      </div>
      <div style={{ display: "flex", gap: "14px", flexWrap: "wrap", fontSize: "12.5px", color: "#475569", padding: 0, borderBottom: "none" }}>
        <span>Topic relevance: <b style={{ color: "#b45309" }}>{starsText(f.relevance)}</b></span>
        <span>Topic clarity: <b style={{ color: "#b45309" }}>{starsText(f.clarity)}</b></span>
        <span>Engagement: <b style={{ color: "#b45309" }}>{starsText(f.engagement)}</b></span>
        {f.durationAppropriate !== undefined && f.durationAppropriate !== null && f.durationAppropriate !== "" && (
          <span>
            Length right:{" "}
            <b style={{ color: "#334155" }}>
              {typeof f.durationAppropriate === "boolean" ? (f.durationAppropriate ? "Yes" : "No") : String(f.durationAppropriate)}
            </b>
          </span>
        )}
      </div>
      <div style={{ fontSize: "13px", color: f.comments ? "#1f2937" : "#94a3b8", whiteSpace: "pre-wrap", padding: 0, borderBottom: "none" }}>
        {f.comments ? `“${f.comments}”` : "No comment"}
      </div>
    </div>
  );
  const workshopRow = (w) => (
    <div key={w.id} style={journeyItemStyle}>
      <div style={{ padding: 0, borderBottom: "none" }}>
        <div style={{ fontWeight: 600, color: "#1f2937" }}>{w.title}</div>
        <div style={{ fontSize: "12.5px", color: "#166534" }}>{w.organizer} · {w.status}</div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", padding: 0, borderBottom: "none" }}>
        {feedbackByWorkshop.get(w.id) && statusPill(`${starsText(feedbackByWorkshop.get(w.id).overall)} feedback`, { backgroundColor: "#fef3c7", color: "#92400e" })}
        {attendedWorkshopIds.has(w.id)
          ? statusPill("Attended", { backgroundColor: "#d1fae5", color: "#065f46" })
          : statusPill("Not attended", { backgroundColor: "#f1f5f9", color: "#64748b" })}
        <span style={{ fontSize: "12.5px", color: "#6b7280" }}>{formatDateText(w.date, "—")}</span>
      </div>
    </div>
  );
  const applicationRow = (app, tint) => {
    const live = jobApplicationStatus.byJobId.get(app.id);
    return (
      <div key={app.id} style={journeyItemStyle}>
        <div style={{ padding: 0, borderBottom: "none" }}>
          <div style={{ fontWeight: 600, color: "#1f2937" }}>{app.title}</div>
          <div style={{ fontSize: "12.5px", color: tint }}>{app.company} · {app.status}</div>
          {live && (live.stage || live.finalStatus) && (
            <div style={{ display: "flex", gap: "6px", alignItems: "center", marginTop: "6px", flexWrap: "wrap", padding: 0, borderBottom: "none" }}>
              {live.stage && <span style={{ fontSize: "11px", color: "#64748b" }}>{live.stage}</span>}
              {live.finalStatus && statusPill(live.finalStatus, getFinalStatusColors(live.finalStatus))}
            </div>
          )}
        </div>
        <div style={{ fontSize: "12.5px", color: "#6b7280", padding: 0, borderBottom: "none" }}>Applied: {formatDateDDMMMYYYY(app.appliedAt)}</div>
      </div>
    );
  };
  const trackerRow = (record, index) => (
    <div key={record.applicationId || `${record.jobId || "app"}-${index}`} style={journeyItemStyle}>
      <div style={{ padding: 0, borderBottom: "none" }}>
        <div style={{ fontWeight: 600, color: "#1f2937" }}>{record.title || "Application (requirement not linked in the tracker)"}</div>
        <div style={{ fontSize: "12.5px", color: "#475569" }}>
          {[record.company, record.type, record.stage].filter(Boolean).join(" · ") || "—"}
        </div>
      </div>
      <div style={{ padding: 0, borderBottom: "none" }}>{record.finalStatus && statusPill(record.finalStatus, getFinalStatusColors(record.finalStatus))}</div>
    </div>
  );
  // Placed / Joined: what they joined as, where, and their feedback on it.
  const placementRow = (record, index) => {
    const feedback = placementFeedback.get(record.applicationId);
    const role = record.profileName || record.title || "";
    const company = record.clientName || record.company || "";
    return (
      <div key={record.applicationId || index} style={{ ...journeyItemStyle, alignItems: "center" }}>
        <div style={{ padding: 0, borderBottom: "none" }}>
          <div style={{ fontWeight: 600, color: "#1f2937" }}>{company || "Company not given in the tracker"}</div>
          <div style={{ fontSize: "12.5px", color: "#475569" }}>{role || "—"}</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", padding: 0, borderBottom: "none" }}>
          {feedback && statusPill(feedback.overallRating ? `★ ${feedback.overallRating} feedback` : "Feedback added", { backgroundColor: "#fef3c7", color: "#92400e" })}
          {record.finalStatus && statusPill(record.finalStatus, getFinalStatusColors(record.finalStatus))}
          {record.applicationId && (
            <button
              type="button"
              onClick={() => setFeedbackPlacement({ applicationId: record.applicationId, company, role })}
              style={{ border: "1px solid #8a9a2f", background: feedback ? "#fff" : "var(--primary)", color: feedback ? "#4a5a12" : "var(--on-primary)", borderRadius: "8px", padding: "5px 12px", fontSize: "12.5px", fontWeight: 600, cursor: "pointer" }}
            >
              {feedback ? "View / edit feedback" : "+ Add feedback"}
            </button>
          )}
        </div>
      </div>
    );
  };
  const allocationRow = (alloc) => (
    <div key={alloc.id} style={journeyItemStyle}>
      <div style={{ padding: 0, borderBottom: "none" }}>
        <div style={{ fontWeight: 600, color: "#1f2937" }}>{alloc.title}</div>
        <div style={{ fontSize: "12.5px", color: "#475569" }}>
          {alloc.company} · {alloc.type}{alloc.city && alloc.city !== "—" ? ` · ${alloc.city}` : ""}
        </div>
      </div>
      <div style={{ fontSize: "12.5px", color: "#6b7280", padding: 0, borderBottom: "none" }}>Allocated: {formatDateDDMMMYYYY(alloc.allocatedAt)}</div>
    </div>
  );

  const journeySummary = [
    [
      { key: "workshops", label: "Workshops Applied", value: appliedWorkshops.length, color: "#166534", details: () => journeyList(appliedWorkshops, workshopRow) },
      { key: "attended", label: "Attended", value: attendedWorkshopList.length, color: "#166534", details: () => journeyList(attendedWorkshopList, workshopRow) },
      { key: "wsfeedback", label: "Workshop Feedback", value: workshopFeedback.length, color: "#b45309", details: () => journeyList(workshopFeedback, feedbackRow) },
    ],
    [
      { key: "jobs", label: "Job Applications", value: appliedJobs.length, color: "#0c4a6e", details: () => journeyList(appliedJobs, (a) => applicationRow(a, "#0c4a6e")) },
      { key: "shortlisted", label: "Shortlistings", value: shortlistedRecords.length, color: "#0c4a6e", wait: trackerLoading, details: () => journeyList(shortlistedRecords, trackerRow) },
      { key: "rejected", label: "Rejected", value: rejectedRecords.length, color: "#991b1b", wait: trackerLoading, details: () => journeyList(rejectedRecords, trackerRow) },
      { key: "joined", label: "Placed / Joined", value: joinedRecords.length, color: "#0c4a6e", wait: trackerLoading, details: () => journeyList(joinedRecords, placementRow) },
    ],
    [
      { key: "projects", label: "Project Applications", value: appliedProjects.length, color: "#6b21a8", details: () => journeyList(appliedProjects, (a) => applicationRow(a, "#6b21a8")) },
      { key: "tcs", label: "TCS Applications", value: appliedTcs.length, color: "#9a3412", details: () => journeyList(appliedTcs, (a) => applicationRow(a, "#9a3412")) },
      { key: "allocations", label: "Allocations", value: memberAllocations.length, color: "#0f766e", wait: allocationsLoading, details: () => journeyList(memberAllocations, allocationRow) },
    ],
  ];
  const allJourneyKeys = journeySummary.flat().map((item) => item.key);
  const toggleJourneyItem = (key) =>
    setOpenJourneyItems((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const allJourneyOpen = allJourneyKeys.every((key) => openJourneyItems.has(key));

  const renderJourneySummary = () => (
    <div style={{ padding: "16px 20px", borderRadius: "12px", border: "1px solid #e2e8f0", background: "#fff", marginBottom: "16px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", marginBottom: "10px" }}>
        <strong style={{ fontSize: "16px", color: "#1f2937" }}>Journey Summary</strong>
        <button
          type="button"
          onClick={() => setOpenJourneyItems(allJourneyOpen ? new Set() : new Set(allJourneyKeys))}
          style={{ border: "1px solid #cbd5e1", background: "#fff", color: "#334155", borderRadius: "8px", padding: "5px 12px", fontSize: "12.5px", fontWeight: 600, cursor: "pointer" }}
        >
          {allJourneyOpen ? "Hide all details" : "Show all details"}
        </button>
      </div>
      <div style={{ fontSize: "12px", color: "#94a3b8", marginBottom: "10px" }}>Click any item to see its details.</div>
      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        {journeySummary.map((line, lineIndex) => {
          const openInLine = line.filter((item) => openJourneyItems.has(item.key));
          return (
            <div key={lineIndex}>
              <div style={{ fontSize: "14.5px", lineHeight: 1.7 }}>
                {line.map((item, itemIndex) => {
                  const pending = applicationsLoading || item.wait;
                  const faded = !pending && item.value === 0;
                  const open = openJourneyItems.has(item.key);
                  return (
                    <span key={item.key}>
                      <button
                        type="button"
                        onClick={() => toggleJourneyItem(item.key)}
                        aria-expanded={open}
                        style={{
                          border: "none", background: open ? "#f1f6d6" : "transparent", padding: "1px 4px", borderRadius: "6px",
                          font: "inherit", cursor: "pointer",
                          color: faded ? "#b8bec8" : pending ? "#94a3b8" : item.color, fontWeight: faded ? 500 : 700,
                          textDecoration: open ? "none" : "underline dotted", textUnderlineOffset: "3px",
                        }}
                      >
                        {item.label} ({pending ? "…" : item.value}) <span aria-hidden="true" style={{ fontSize: "10px" }}>{open ? "▾" : "▸"}</span>
                      </button>
                      {itemIndex < line.length - 1 && <span style={{ color: "#cbd5e1" }}>, </span>}
                    </span>
                  );
                })}
              </div>
              {openInLine.map((item) => (
                <div key={item.key} style={{ margin: "8px 0 6px", padding: "12px 14px", borderRadius: "10px", background: "#fcfdf7", border: "1px solid #e6eeb0" }}>
                  <div style={{ fontSize: "13.5px", fontWeight: 700, color: item.color, marginBottom: "8px" }}>
                    {item.label} ({applicationsLoading || item.wait ? "…" : item.value})
                  </div>
                  {applicationsLoading || item.wait ? <SkeletonLoader rows={2} compact /> : item.details()}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );

  // ---------- Rating form cards ----------
  const starsFieldOf = (draft) => (draft.ratingType === RATING_TYPES.referrer ? "referrerRating" : "boRating");
  const remarksFieldOf = (draft) => (draft.ratingType === RATING_TYPES.referrer ? "referrerRemarks" : "boRemarks");
  const cardLabelStyle = { fontSize: "12px", fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase", color: "#9ca3af" };
  const renderBlacklistedBadge = (compact = false) => (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: "8px", padding: compact ? "4px 10px" : "8px 16px", borderRadius: "8px",
      background: "#dc2626", color: "#fff", fontWeight: 800, fontSize: compact ? "12px" : "14px", letterSpacing: "0.06em", textTransform: "uppercase",
    }}>
      ⛔ Blacklisted
    </span>
  );
  // "RATING" card: big stars, always shown; ticking "Mark as blacklisted" only turns that button red.
  const renderRatingCard = (draft, update, compact = false) => {
    const field = starsFieldOf(draft);
    const stars = Number(draft[field]) || 0;
    const blacklisted = !!draft.blacklisted;
    const toggleBlacklist = () => update("blacklisted", !blacklisted);
    return (
      <div style={{
        padding: compact ? "10px 12px" : "14px 18px", borderRadius: "12px",
        background: "#fafaf6", border: "1px solid #e7e9df",
      }}>
        <div style={{ ...cardLabelStyle, marginBottom: compact ? "8px" : "10px" }}>Rating</div>
          <div style={{ display: "flex", alignItems: "center", gap: compact ? "4px" : "6px", flexWrap: "wrap" }}>
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                onClick={() => update(field, star)}
                aria-label={`${star} star${star > 1 ? "s" : ""}`}
                style={{
                  border: "none", background: "none", padding: "0 2px", cursor: "pointer", lineHeight: 1,
                  fontSize: compact ? "22px" : "30px", color: star <= stars ? "#f59e0b" : "#d1d5db",
                }}
              >
                ★
              </button>
            ))}
            <span style={{ marginLeft: "10px", fontSize: compact ? "12px" : "14px", fontWeight: 600, color: stars ? "#92400e" : "#9ca3af" }}>
              {stars ? `${stars} / 5` : "Click a star"}
            </span>
          </div>
          {/* Blacklisted: a black star under the 5 stars (grey until selected). */}
          <div style={{ display: "flex", alignItems: "center", gap: compact ? "4px" : "6px", marginTop: compact ? "6px" : "10px" }}>
            <button
              type="button"
              onClick={toggleBlacklist}
              aria-pressed={blacklisted}
              aria-label={blacklisted ? "Blacklisted (click to remove)" : "Mark as blacklisted"}
              title={blacklisted ? "Blacklisted (click to remove)" : "Mark as blacklisted"}
              style={{
                border: "none", background: "none", padding: "0 2px", cursor: "pointer", lineHeight: 1,
                fontSize: compact ? "22px" : "30px", color: blacklisted ? "#111827" : "#d1d5db",
              }}
            >
              ★
            </button>
            <span
              onClick={toggleBlacklist}
              style={{ marginLeft: "10px", cursor: "pointer", userSelect: "none", fontSize: compact ? "12px" : "14px", fontWeight: blacklisted ? 800 : 600, color: blacklisted ? "#111827" : "#9ca3af" }}
            >
              {blacklisted ? "Blacklisted" : "Blacklisted (click the star to mark)"}
            </span>
          </div>
      </div>
    );
  };
  // "REMARKS / FEEDBACK" card
  const renderRemarksCard = (draft, update, compact = false) => {
    const field = remarksFieldOf(draft);
    return (
      <div style={{ padding: compact ? "10px 12px" : "14px 18px", borderRadius: "12px", background: "#fafaf6", border: "1px solid #e7e9df" }}>
        <div style={{ ...cardLabelStyle, marginBottom: "8px" }}>Remarks / Feedback</div>
        <textarea
          value={draft[field] || ""}
          onChange={(e) => update(field, e.target.value)}
          placeholder="What went well, what needs to improve…"
          rows={compact ? 2 : 4}
          style={{ width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: "8px", border: "1px solid #e2e8f0", background: "#fff", resize: "vertical", fontSize: "14px" }}
        />
      </div>
    );
  };

  return (
    <>
      {/* Shared autocomplete source for the "Logged By" / "Rated By" text inputs.
          Rendered once here (not inside the notes .map()) so both fields — and
          every note row — reference a single, valid, non-duplicated id. */}
      <datalist id="bo-employees-datalist">
        {boEmployeeOptions.map((option) => (
          <option key={option} value={option} />
        ))}
      </datalist>

      {/* Toast Notification */}
      {toast.show && (
        <div
          style={{
            position: "fixed",
            top: "20px",
            right: "20px",
            backgroundColor: toast.type === "success" ? "#16a34a" : "#dc2626",
            color: "white",
            padding: "14px 24px",
            borderRadius: "8px",
            boxShadow: "0 10px 25px -5px rgba(0,0,0,0.3)",
            zIndex: 10000,
            display: "flex",
            alignItems: "center",
            gap: "12px",
            minWidth: "300px",
            animation: "slideIn 0.4s ease-out",
          }}
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            {toast.type === "success" ? (
              <path d="M20 6L9 17l-5-5" />
            ) : (
              <path d="M18 6L6 18M6 6l12 12" />
            )}
          </svg>
          <span style={{ fontWeight: "500" }}>{toast.message}</span>
        </div>
      )}

      {feedbackPlacement && (
        <PlacementFeedbackModal
          memberId={userId}
          memberName={fullName}
          placement={feedbackPlacement}
          onClose={() => setFeedbackPlacement(null)}
          onSaved={(saved) => {
            setPlacementFeedback((current) => new Map(current).set(saved.id, saved));
            setFeedbackPlacement(null);
            showToast("Feedback saved.", "success");
          }}
        />
      )}

      {/* Modal */}
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal-content wide" onClick={(e) => e.stopPropagation()}>
          {/* Header */}
          <div className="modal-header">
            <div style={{ flex: 1 }}>
              <h2>{fullName}</h2>
              {/* <p style={{ margin: "5px 0", opacity: 0.9, fontSize: "15px" }}>
                {phoneNumber || "N/A"}
              </p>
              <p style={{ margin: "5px 0", opacity: 0.9, fontSize: "15px" }}>
                {normalizedMember.email || "N/A"}
              </p> */}
            </div>

            {(onOpenTag || onOpenPartner) && (
              <div style={{ display: "flex", gap: "8px", marginRight: "16px" }}>
                {onOpenTag && (
                  <button type="button" onClick={onOpenTag} style={{ height: "28px", padding: "0 12px", borderRadius: "4px", border: "1px solid #fff", background: "transparent", color: "#fff", fontWeight: 600, fontSize: "12px", cursor: "pointer" }}>
                    + Tag
                  </button>
                )}
                {onOpenPartner && (
                  <button type="button" onClick={onOpenPartner} style={{ height: "28px", padding: "0 12px", borderRadius: "4px", border: "1px solid #fff", background: "transparent", color: "#fff", fontWeight: 600, fontSize: "12px", cursor: "pointer" }}>
                    Regional Partner
                  </button>
                )}
              </div>
            )}

            <div style={{ marginRight: "16px", marginTop: "2px" }}>
              {renderStars()}
            </div>

            {pager && <RecordPager {...pager} dark style={{ marginRight: "12px" }} />}

          </div>

          {/* Tabs */}
          <div className="modal-tabs">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                className={`tab ${activeTab === tab.id ? "active" : ""}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Body */}
          <div className="modal-body" style={{ minHeight: "400px", padding: "20px" }}>
            {/* PERSONAL TAB */}
            {activeTab === "personal" && (
              <div className="detail-grid">
                <div><strong>Full Name:</strong> {fullName}</div>
                <div><strong>Email:</strong> {normalizedMember.email || "-"}</div>
                <div><strong>Mobile:</strong> {phoneNumber || "-"}</div>
                <div><strong>Gender:</strong> {normalizedMember.gender || "-"}</div>
                <div><strong>Date of Birth:</strong> {formatDateText(normalizedMember.dateofbirth)}</div>
                <div><strong>Current City:</strong> {normalizedMember.city || "-"}</div>
                <div><strong>State:</strong> {normalizedMember.state || "-"}</div>
                <div><strong>Country:</strong> {normalizedMember.country || "India"}</div>
                <div><strong>Preferred Job Location:</strong> {normalizedMember.preferred_job_location || "-"}</div>
                <div><strong>Permanent Address:</strong> {normalizedMember.permanent_address || "-"}</div>
                <div><strong>PIN Code:</strong> {normalizedMember.pincode || "-"}</div>
                <div><strong>Father's Name:</strong> {normalizedMember.father_name || "-"}</div>
                <div><strong>Mother's Name:</strong> {normalizedMember.mother_name || "-"}</div>
              </div>
            )}

            {/* EDUCATION TAB */}
            {activeTab === "education" && (
              <div className="detail-grid">
                <div><strong>Education:</strong> {normalizedMember.graduation_course || normalizedMember.education || "-"}</div>
                <div><strong>MBA:</strong> {normalizedMember.mba || "-"}</div>
                <div><strong>English Proficiency:</strong> {normalizedMember.english_proficiency || normalizedMember.english || "-"}</div>
                <div><strong>IT Skills:</strong> {normalizedMember.it_skills || "-"}</div>
              </div>
            )}

            {/* SERVICE TAB */}
            {activeTab === "service" && (
              <div className="detail-grid">
                <div><strong>Service/Category:</strong> {normalizedMember.service || "-"}</div>
                <div><strong>Category:</strong> {getMemberCategory(normalizedMember) || "-"}</div>
                <div><strong>Rank:</strong> {normalizedMember.rank || "-"}</div>
                <div><strong>Level:</strong> {normalizedMember.level || "-"}</div>
                <div><strong>Trade:</strong> {normalizedMember.trade || "-"}</div>
                <div><strong>Year of Commission:</strong> {normalizedMember.year_of_commission || "-"}</div>
                <div><strong>Actual Retirement Date:</strong> {formatDateText(normalizedMember.actual_retirement_date)}</div>
                <div><strong>Planned Retirement Date:</strong> {formatDateText(normalizedMember.planned_retirement_date)}</div>
              </div>
            )}

            {/* EXPERIENCE TAB */}
            {activeTab === "experience" && (
              <div className="detail-grid">
                <div><strong>Govt Experience:</strong> {normalizedMember.govt_experience || "-"}</div>
                <div><strong>Corporate Experience:</strong> {normalizedMember.corporate_experience || "-"}</div>
                <div><strong>Total Experience:</strong> {normalizedMember.total_experience || "-"}</div>
                <div><strong>Work Experience:</strong> {normalizedMember.work_experience || "-"}</div>
              </div>
            )}

            {/* BO JOURNEY TAB - UPDATED */}
            {activeTab === "bojourney" && (
              <div>
                {renderJourneySummary()}
              </div>
            )}

            {/* JOB PREFERENCES TAB */}
            {activeTab === "job" && (
              <div className="detail-grid">
                <div><strong>Applied Jobs:</strong> {normalizedMember.open_jobs || "-"}</div>
                <div><strong>Preferred Job Location:</strong> {normalizedMember.preferred_job_location || "Anywhere"}</div>
                <div><strong>Current City:</strong> {normalizedMember.city || "-"}</div>
                <div><strong>Current CTC:</strong> {normalizedMember.current_ctc || "0"}</div>
                <div><strong>Expected CTC:</strong> {normalizedMember.expected_ctc || "0"}</div>
                <div><strong>Notice Period:</strong> {normalizedMember.notice_period || "-"}</div>
              </div>
            )}

            {/* DOCUMENTS TAB */}
            {activeTab === "documents" && (
              <div className="detail-grid">
                <div>
                  <strong>Resume:</strong>{" "}
                  {normalizedMember.resume_fileurl ? (
                    <a href={normalizedMember.resume_fileurl} target="_blank" rel="noopener noreferrer" style={{ color: "#5f6f14" }}>
                      View Resume
                    </a>
                  ) : "Not Uploaded"}
                </div>
                <div>
                  <strong>Photo:</strong>{" "}
                  {normalizedMember.photo_url ? (
                    <a href={normalizedMember.photo_url} target="_blank" rel="noopener noreferrer" style={{ color: "#5f6f14" }}>
                      View Photo
                    </a>
                  ) : "Not Uploaded"}
                </div>
                <div><strong>Member ID:</strong> {normalizedMember.member_id || "-"}</div>
                <div><strong>Registration Date:</strong> {formatDateText(normalizedMember.registration_date || normalizedMember.entry_date)}</div>
              </div>
            )}

            {/* INTERACTION TAB */}
            {activeTab === "interaction" && (
              <div style={{ display: "flex", flexDirection: "column", gap: "40px" }}>
                {/* Add New Notes */}
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
                    <h3 style={{ margin: 0, color: "#1f2937", fontSize: "18px" }}>
                      Add New Interaction Notes
                    </h3>
                    <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                      <button
                        onClick={addNewNote}
                        disabled={loading}
                        style={{
                          padding: "10px 20px",
                          backgroundColor: "#c2d45e",
                          color: "#243014",
                          border: "none",
                          borderRadius: "6px",
                          fontWeight: "500",
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          gap: "8px",
                        }}
                      >
                        <span style={{ fontSize: "18px" }}>+</span> ADD NOTE
                      </button>
                    </div>
                  </div>

                  {newNotesList.length === 0 ? (
                    <p style={{ textAlign: "center", color: "#9ca3af", fontStyle: "italic", padding: "30px 0" }}>
                      Click "ADD NOTE" to start adding new interactions.
                    </p>
                  ) : (
                    <>
                      {newNotesList.map((note) => (
                        <div
                          key={note.id}
                          style={{
                            border: "1px solid #d1d5db",
                            borderRadius: "8px",
                            padding: "16px",
                            marginBottom: "16px",
                            backgroundColor: "#f9fafb",
                          }}
                        >
                          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)", gap: "12px", alignItems: "start", marginBottom: "14px" }}>
                            <div>
                              <label style={{ fontSize: "13px", color: "#6b7280" }}>Member Name</label>
                              <input
                                type="text"
                                value={note.contactPerson}
                                readOnly
                                style={{
                                  width: "100%",
                                  padding: "10px",
                                  borderRadius: "6px",
                                  border: "1px solid #c2d45e",
                                  backgroundColor: "#f1f6d6",
                                  fontWeight: "500",
                                  color: "#5f6f14",
                                }}
                              />
                            </div>
                            <div>
                              <label style={{ fontSize: "13px", color: "#6b7280" }}>Logged By</label>
                              <input
                                type="text"
                                list="bo-employees-datalist"
                                value={note.loggedBy}
                                onChange={(e) => updateNewNote(note.id, "loggedBy", e.target.value)}
                                placeholder="Who is logging this interaction?"
                                style={{
                                  width: "100%",
                                  padding: "10px",
                                  borderRadius: "6px",
                                  border: "1px solid #d1d5db",
                                  backgroundColor: "#fff",
                                }}
                              />
                              {boEmployeesLoadFailed && (
                                <div style={{ fontSize: "11px", color: "#b45309", marginTop: "4px" }}>
                                  Employee directory unavailable — type the name manually.
                                </div>
                              )}
                            </div>
                          </div>

                          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.6fr) minmax(0, 1fr) minmax(0, 1fr)", gap: "12px", alignItems: "start" }}>
                            <div>
                              <label style={{ fontSize: "13px", color: "#6b7280" }}>Notes</label>
                              <textarea
                                value={note.notes}
                                onChange={(e) => updateNewNote(note.id, "notes", e.target.value)}
                                placeholder="Add notes about interaction..."
                                rows="3"
                                style={{
                                  width: "100%",
                                  padding: "10px",
                                  borderRadius: "6px",
                                  border: "1px solid #d1d5db",
                                  resize: "vertical",
                                }}
                              />
                            </div>

                            <div>
                              <label style={{ fontSize: "13px", color: "#6b7280" }}>Next Action</label>
                              <input
                                type="text"
                                value={note.nextAction}
                                onChange={(e) => updateNewNote(note.id, "nextAction", e.target.value)}
                                placeholder="e.g., Follow up call"
                                style={{
                                  width: "100%",
                                  padding: "10px",
                                  borderRadius: "6px",
                                  border: "1px solid #d1d5db",
                                }}
                              />
                            </div>

                            <div>
                              <label style={{ fontSize: "13px", color: "#6b7280" }}>Follow-up Date</label>
                              <input
                                type="date"
                                value={note.followUpDate}
                                onChange={(e) => updateNewNote(note.id, "followUpDate", e.target.value)}
                                style={{
                                  width: "100%",
                                  padding: "10px",
                                  borderRadius: "6px",
                                  border: "1px solid #d1d5db",
                                }}
                              />
                              {note.followUpDate && (
                                <div style={{ fontSize: "12px", color: "#4b5563", marginTop: "4px" }}>
                                  {formatDateDDMMMYYYY(note.followUpDate)}
                                </div>
                              )}
                            </div>
                          </div>

                          {false && (
                            <div style={{ marginTop: "16px", padding: "16px", backgroundColor: "#ffffff", borderRadius: "8px", border: "1px solid #e5e7eb" }}>
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                                <div>
                                  <div style={{ fontSize: "13px", color: "#6b7280", marginBottom: "8px" }}>Work Related Rating</div>
                                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                                    {[1, 2, 3, 4, 5].map((star) => (
                                      <button
                                        key={star}
                                        type="button"
                                        onClick={() => updateNewNote(note.id, "workRating", star)}
                                        style={{
                                          border: "none",
                                          background: "transparent",
                                          cursor: "pointer",
                                          padding: 0,
                                          lineHeight: 1,
                                        }}
                                        title={`${star} star${star > 1 ? "s" : ""}`}
                                      >
                                        <span
                                          aria-hidden="true"
                                          style={{
                                            color: star <= Number(note.workRating) ? "#f59e0b" : "#d1d5db",
                                            fontSize: "22px",
                                          }}
                                        >
                                          ★
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                <div style={{ minWidth: "140px", textAlign: "right", color: "#6b7280", fontSize: "13px" }}>
                                  Selected: {note.workRating ? `${note.workRating}/5` : "Not selected"}
                                </div>
                              </div>
                            </div>
                          )}

                          {false && (
                            <div style={{ marginTop: "16px", padding: "16px", backgroundColor: "#ffffff", borderRadius: "8px", border: "1px solid #e5e7eb" }}>
                              <div style={{ fontSize: "13px", color: "#6b7280", marginBottom: "10px", fontWeight: "600" }}>
                                BO Employee Checklist
                              </div>
                              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "10px" }}>
                                {BO_CHECKLIST_ITEMS.map((item) => (
                                  <label
                                    key={item}
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: "10px",
                                      padding: "10px 12px",
                                      border: "1px solid #e5e7eb",
                                      borderRadius: "8px",
                                      backgroundColor: note.boChecklist?.[item] ? "#ecfeff" : "#f9fafb",
                                    }}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={Boolean(note.boChecklist?.[item])}
                                      onChange={(e) =>
                                        updateNewNote(note.id, "boChecklist", {
                                          ...note.boChecklist,
                                          [item]: e.target.checked,
                                        })
                                      }
                                    />
                                    <span style={{ fontSize: "14px", color: "#374151" }}>{item}</span>
                                  </label>
                                ))}
                              </div>
                              <div style={{ marginTop: "14px" }}>
                                <label style={{ fontSize: "13px", color: "#6b7280" }}>BO Remarks</label>
                                <textarea
                                  value={note.boRemarks}
                                  onChange={(e) => updateNewNote(note.id, "boRemarks", e.target.value)}
                                  placeholder="Add remarks for BO employee rating..."
                                  rows="3"
                                  style={{
                                    width: "100%",
                                    padding: "10px",
                                    borderRadius: "6px",
                                    border: "1px solid #d1d5db",
                                    resize: "vertical",
                                  }}
                                />
                              </div>
                            </div>
                          )}

                          {false && (
                            <div style={{ marginTop: "16px", padding: "16px", backgroundColor: "#ffffff", borderRadius: "8px", border: "1px solid #e5e7eb" }}>
                              <div style={{ marginBottom: "10px" }}>
                                <div style={{ fontSize: "13px", color: "#6b7280", marginBottom: "8px" }}>Referrer Rating</div>
                                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                                  {[1, 2, 3, 4, 5].map((star) => (
                                    <button
                                      key={star}
                                      type="button"
                                      onClick={() => updateNewNote(note.id, "referrerRating", star)}
                                      style={{
                                        border: "none",
                                        background: "transparent",
                                        cursor: "pointer",
                                        padding: 0,
                                        lineHeight: 1,
                                      }}
                                      title={`${star} star${star > 1 ? "s" : ""}`}
                                    >
                                      <span
                                        aria-hidden="true"
                                        style={{
                                          color: star <= Number(note.referrerRating) ? "#f59e0b" : "#d1d5db",
                                          fontSize: "22px",
                                        }}
                                      >
                                        ★
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div>
                                <label style={{ fontSize: "13px", color: "#6b7280" }}>Referrer Remarks</label>
                                <textarea
                                  value={note.referrerRemarks}
                                  onChange={(e) => updateNewNote(note.id, "referrerRemarks", e.target.value)}
                                  placeholder="Add remarks for the referrer..."
                                  rows="3"
                                  style={{
                                    width: "100%",
                                    padding: "10px",
                                    borderRadius: "6px",
                                    border: "1px solid #d1d5db",
                                    resize: "vertical",
                                  }}
                                />
                              </div>
                            </div>
                          )}

                          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", marginTop: "16px" }}>
                            <button
                              onClick={() => deleteNewNote(note.id)}
                              style={{
                                background: "none",
                                border: "none",
                                cursor: "pointer",
                                padding: "8px",
                                color: "#ef4444",
                              }}
                              title="Delete"
                            >
                              <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
                                <path d="M6 4V2a2 2 0 012-2h4a2 2 0 012 2v2h5a1 1 0 110 2h-1v11a2 2 0 01-2 2H6a2 2 0 01-2-2V6H3a1 1 0 110-2h5zm2 0h4V2H8v2zm1 4a1 1 0 012 0v7a1 1 0 01-2 0V8zm4 0a1 1 0 012 0v7a1 1 0 01-2 0V8z" />
                              </svg>
                            </button>
                          </div>
                        </div>
                      ))}

                      <div style={{ textAlign: "right", marginTop: "10px" }}>
                        <button
                          onClick={handleSaveAllNotes}
                          disabled={loading}
                          style={{
                            padding: "12px 32px",
                            backgroundColor: "#16a34a",
                            color: "white",
                            border: "none",
                            borderRadius: "6px",
                            fontWeight: "600",
                            cursor: loading ? "not-allowed" : "pointer",
                            opacity: loading ? 0.7 : 1,
                          }}
                        >
                          {loading ? "Saving..." : "SAVE ALL NOTES"}
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* History Table */}
                <div>
                  <h3 style={{ margin: "0 0 16px", color: "#1f2937", fontSize: "18px" }}>
                    Interaction History ({noteEntries.length})
                  </h3>

                  {loading && <SkeletonLoader rows={5} />}

                  {!loading && noteEntries.length === 0 && (
                    <p style={{ textAlign: "center", color: "#9ca3af", fontStyle: "italic", padding: "50px 0" }}>
                      No past interactions recorded yet.
                    </p>
                  )}

                  {!loading && noteEntries.length > 0 && (
                    <div style={{ overflowX: "auto", borderRadius: "8px", boxShadow: "0 4px 6px -1px rgba(0,0,0,0.1)" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "14px" }}>
                        <thead>
                          <tr style={{ backgroundColor: "#c2d45e", color: "#243014" }}>
                            <th style={{ padding: "14px 16px", textAlign: "left", fontWeight: "600" }}>Date</th>
                            <th style={{ padding: "14px 16px", textAlign: "left", fontWeight: "600" }}>Member Name</th>
                            <th style={{ padding: "14px 16px", textAlign: "left", fontWeight: "600" }}>Notes</th>
                            <th style={{ padding: "14px 16px", textAlign: "left", fontWeight: "600" }}>Next Action</th>
                            <th style={{ padding: "14px 16px", textAlign: "left", fontWeight: "600" }}>Follow-up Date</th>
                            <th style={{ padding: "14px 16px", textAlign: "left", fontWeight: "600" }}>Logged By</th>
                            <th style={{ padding: "14px 16px", textAlign: "left", fontWeight: "600" }}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {noteEntries.map((note, index) => {
                            const isEditing = editingNoteId === note.id;
                            const isConfirmingDelete = confirmDeleteNoteId === note.id;
                            return (
                              <tr
                                key={note.id}
                                style={{
                                  backgroundColor: isEditing ? "#f1f6d6" : index % 2 === 0 ? "#f9fafb" : "#ffffff",
                                }}
                              >
                                <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb" }}>
                                  {note.date}
                                </td>
                                <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb" }}>
                                  {note.contactPerson}
                                </td>
                                {isEditing ? (
                                  <>
                                    <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb", minWidth: "200px" }}>
                                      <textarea
                                        value={editNoteDraft.notes}
                                        onChange={(e) => updateEditNoteDraft("notes", e.target.value)}
                                        rows="3"
                                        style={{ width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid #93c5fd", resize: "vertical" }}
                                      />
                                    </td>
                                    <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb", minWidth: "150px" }}>
                                      <input
                                        type="text"
                                        value={editNoteDraft.nextAction}
                                        onChange={(e) => updateEditNoteDraft("nextAction", e.target.value)}
                                        style={{ width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid #93c5fd" }}
                                      />
                                    </td>
                                    <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb", minWidth: "150px" }}>
                                      <input
                                        type="date"
                                        value={editNoteDraft.followUpDate}
                                        onChange={(e) => updateEditNoteDraft("followUpDate", e.target.value)}
                                        style={{ width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid #93c5fd" }}
                                      />
                                    </td>
                                    <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb", minWidth: "150px" }}>
                                      <input
                                        type="text"
                                        list="bo-employees-datalist"
                                        value={editNoteDraft.loggedBy}
                                        onChange={(e) => updateEditNoteDraft("loggedBy", e.target.value)}
                                        style={{ width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid #93c5fd" }}
                                      />
                                    </td>
                                  </>
                                ) : (
                                  <>
                                    <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb", whiteSpace: "pre-wrap", maxWidth: "350px" }}>
                                      {note.notes}
                                    </td>
                                    <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb" }}>
                                      {note.nextAction}
                                    </td>
                                    <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb" }}>
                                      {note.followUpDate}
                                    </td>
                                    <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb" }}>
                                      {note.loggedBy}
                                    </td>
                                  </>
                                )}
                                <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb", minWidth: "160px" }}>
                                  {isEditing ? (
                                    <div style={{ display: "flex", gap: "8px" }}>
                                      <button
                                        onClick={saveEditNote}
                                        disabled={loading}
                                        style={{ padding: "6px 14px", backgroundColor: "#16a34a", color: "white", border: "none", borderRadius: "6px", fontWeight: "600", fontSize: "13px", cursor: loading ? "not-allowed" : "pointer" }}
                                      >
                                        Save
                                      </button>
                                      <button
                                        onClick={cancelEditNote}
                                        disabled={loading}
                                        style={{ padding: "6px 14px", backgroundColor: "#e5e7eb", color: "#1f2937", border: "none", borderRadius: "6px", fontWeight: "600", fontSize: "13px", cursor: loading ? "not-allowed" : "pointer" }}
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : isConfirmingDelete ? (
                                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                                      <span style={{ fontSize: "12.5px", color: "#991b1b" }}>Delete this entry?</span>
                                      <div style={{ display: "flex", gap: "8px" }}>
                                        <button
                                          onClick={() => deleteNoteEntry(note.id)}
                                          disabled={loading}
                                          style={{ padding: "6px 14px", backgroundColor: "#dc2626", color: "white", border: "none", borderRadius: "6px", fontWeight: "600", fontSize: "13px", cursor: loading ? "not-allowed" : "pointer" }}
                                        >
                                          Yes
                                        </button>
                                        <button
                                          onClick={() => setConfirmDeleteNoteId(null)}
                                          disabled={loading}
                                          style={{ padding: "6px 14px", backgroundColor: "#e5e7eb", color: "#1f2937", border: "none", borderRadius: "6px", fontWeight: "600", fontSize: "13px", cursor: loading ? "not-allowed" : "pointer" }}
                                        >
                                          No
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div style={{ display: "flex", gap: "8px" }}>
                                      <button
                                        onClick={() => startEditNote(note)}
                                        style={{ padding: "6px 14px", backgroundColor: "#c2d45e", color: "#243014", border: "none", borderRadius: "6px", fontWeight: "600", fontSize: "13px", cursor: "pointer" }}
                                      >
                                        Edit
                                      </button>
                                      <button
                                        onClick={() => setConfirmDeleteNoteId(note.id)}
                                        style={{ padding: "6px 14px", backgroundColor: "#fee2e2", color: "#dc2626", border: "1px solid #fecaca", borderRadius: "6px", fontWeight: "600", fontSize: "13px", cursor: "pointer" }}
                                      >
                                        Delete
                                      </button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* RATING TAB */}
            {activeTab === "rating" && (
              <div style={{ display: "flex", flexDirection: "column", gap: "40px" }}>
                {/* Work Related Rating — from the client portal (clients joined API) */}
                <div>
                  <h3 style={{ margin: "0 0 14px", color: "#1f2937", fontSize: "18px" }}>
                    Work Related Rating
                  </h3>

                  {clientWork.loading && <SkeletonLoader rows={2} />}

                  {!clientWork.loading && clientWork.error && (
                    <p style={{ color: "#b45309", fontSize: "13px", margin: 0 }}>
                      Could not load client ratings right now. Please try again later.
                    </p>
                  )}

                  {!clientWork.loading && !clientWork.error && clientWorkRatings.length === 0 && (
                    <p style={{ textAlign: "center", color: "#9ca3af", fontStyle: "italic", padding: "24px 0", margin: 0 }}>
                      This member has not joined any client project yet, so there is no work rating.
                    </p>
                  )}

                  {!clientWork.loading && !clientWork.error && clientWorkRatings.length > 0 && (
                    <div style={{ overflowX: "auto", borderRadius: "8px", boxShadow: "0 4px 6px -1px rgba(0,0,0,0.1)" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "14px" }}>
                        <thead>
                          <tr style={{ backgroundColor: "#0f766e", color: "white" }}>
                            <th style={{ padding: "12px 16px", textAlign: "left", fontWeight: "600" }}>Client</th>
                            <th style={{ padding: "12px 16px", textAlign: "left", fontWeight: "600" }}>Project</th>
                            <th style={{ padding: "12px 16px", textAlign: "left", fontWeight: "600" }}>Rating</th>
                            <th style={{ padding: "12px 16px", textAlign: "left", fontWeight: "600" }}>Remarks</th>
                          </tr>
                        </thead>
                        <tbody>
                          {clientWorkRatings.map((entry, index) => (
                            <tr key={`${entry.client}-${entry.project}-${index}`} style={{ backgroundColor: index % 2 ? "#f9fafb" : "#ffffff", borderBottom: "1px solid #e5e7eb" }}>
                              <td style={{ padding: "12px 16px" }}>{entry.client || "-"}</td>
                              <td style={{ padding: "12px 16px" }}>{entry.project || "-"}</td>
                              <td style={{ padding: "12px 16px" }}>
                                {entry.rating?.blacklisted ? (
                                  <span style={{ display: "inline-block", padding: "3px 10px", borderRadius: "6px", background: "#dc2626", color: "#fff", fontSize: "12px", fontWeight: 800, letterSpacing: "0.04em", textTransform: "uppercase" }}>
                                    ⛔ Blacklisted
                                  </span>
                                ) : entry.rating ? (
                                  <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                                    {renderRatingStars(Math.round(entry.rating.stars), 16)}
                                    <span style={{ color: "#475569", fontSize: "13px" }}>{entry.rating.stars}/5{entry.rating.label ? ` · ${entry.rating.label}` : ""}</span>
                                  </span>
                                ) : (
                                  <span style={{ color: "#9ca3af", fontStyle: "italic" }}>Not rated yet</span>
                                )}
                              </td>
                              <td style={{ padding: "12px 16px", color: "#475569" }}>
                                {entry.rating?.comment || "-"}
                                {(entry.rating?.ratedBy || entry.rating?.ratedAt) && (
                                  <div style={{ fontSize: "12px", color: "#9ca3af" }}>
                                    {entry.rating.ratedBy ? `by ${entry.rating.ratedBy}` : ""}
                                    {entry.rating.ratedBy && entry.rating.ratedAt ? " · " : ""}
                                    {entry.rating.ratedAt ? formatDateDDMMMYYYY(entry.rating.ratedAt) : ""}
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Add New Rating */}
                <div>
                  <h3 style={{ margin: "0 0 16px", color: "#1f2937", fontSize: "18px" }}>
                    Add New Rating
                  </h3>

                  {ratingDraft && (
                    <div
                      style={{
                        border: "1px solid #d1d5db",
                        borderRadius: "12px",
                        padding: "20px",
                        backgroundColor: "#f9fafb",
                      }}
                    >
                      <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr 1fr", gap: "16px" }}>
                        <div>
                          <label style={{ fontSize: "13px", color: "#6b7280" }}>Member Name</label>
                          <input
                            type="text"
                            value={ratingDraft.contactPerson}
                            readOnly
                            style={{
                              width: "100%",
                              padding: "11px 12px",
                              borderRadius: "8px",
                              border: "1px solid #d9e49a",
                              backgroundColor: "#f1f6d6",
                              color: "#4a5a12",
                              fontWeight: "600",
                            }}
                          />
                        </div>

                        <div>
                          <label style={{ fontSize: "13px", color: "#6b7280" }}>Rating Type</label>
                          <select
                            value={ratingDraft.ratingType}
                            onChange={(e) => updateRatingDraft("ratingType", e.target.value)}
                            style={{
                              width: "100%",
                              padding: "11px 12px",
                              borderRadius: "8px",
                              border: "1px solid #cbd5e1",
                              backgroundColor: "#ffffff",
                              color: "black",
                            }}
                          >
                            <option value={RATING_TYPES.boEmployee}>BO Employee</option>
                            <option value={RATING_TYPES.referrer}>Referrer</option>
                          </select>
                        </div>

                        <div>
                          <label style={{ fontSize: "13px", color: "#6b7280" }}>Rated By</label>
                          <input
                            type="text"
                            list="bo-employees-datalist"
                            value={ratingDraft.ratedBy}
                            onChange={(e) => updateRatingDraft("ratedBy", e.target.value)}
                            placeholder="Who is giving this rating?"
                            style={{
                              width: "100%",
                              padding: "11px 12px",
                              borderRadius: "8px",
                              border: "1px solid #cbd5e1",
                              backgroundColor: "#fff",
                            }}
                          />
                          {boEmployeesLoadFailed && (
                            <div style={{ fontSize: "11px", color: "#b45309", marginTop: "4px" }}>
                              Employee directory unavailable — type the name manually.
                            </div>
                          )}
                        </div>
                      </div>

                      <div style={{ marginTop: "18px", padding: "18px", borderRadius: "14px", backgroundColor: "#ffffff", border: "1px solid #e2e8f0" }}>
                        {ratingDraft.ratingType === RATING_TYPES.workRelated && (
                          <div>
                            <div style={{ fontSize: "14px", fontWeight: "700", marginBottom: "10px", color: "#0f172a" }}>
                              Work Related Rating
                            </div>
                            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                              {[1, 2, 3, 4, 5].map((star) => (
                                <button
                                  key={star}
                                  type="button"
                                  onClick={() => updateRatingDraft("workRating", star)}
                                  style={{
                                    border: "1px solid #e2e8f0",
                                    background: star <= Number(ratingDraft.workRating) ? "#fff7ed" : "#f8fafc",
                                    borderRadius: "10px",
                                    padding: "10px 14px",
                                    cursor: "pointer",
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "8px",
                                    boxShadow: star <= Number(ratingDraft.workRating) ? "0 8px 18px rgba(245,158,11,0.12)" : "none",
                                  }}
                                >
                                   <span style={{ color: star <= Number(ratingDraft.workRating) ? "#f59e0b" : "#cbd5e1", fontSize: "22px" }}>{"★"}</span>
                                  <span style={{ fontWeight: "700", color: "#0f172a" }}>{star}</span>
                                </button>
                              ))}
                            </div>
                            <div style={{ marginTop: "10px", fontSize: "13px", color: "#475569" }}>
                              Selected: {ratingDraft.workRating ? `${ratingDraft.workRating}/5` : "Not selected"}
                            </div>
                          </div>
                        )}

                        {ratingDraft.ratingType === RATING_TYPES.boEmployee && (
                          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                            {renderRatingCard(ratingDraft, updateRatingDraft)}
                            {renderRemarksCard(ratingDraft, updateRatingDraft)}
                          </div>
                        )}

                        {ratingDraft.ratingType === RATING_TYPES.referrer && (
                          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                            {renderRatingCard(ratingDraft, updateRatingDraft)}
                            <div style={{ padding: "14px 18px", borderRadius: "12px", background: "#fafaf6", border: "1px solid #e7e9df" }}>
                              <div style={{ ...cardLabelStyle, marginBottom: "10px" }}>Referrer</div>
                              {renderReferrerPicker(ratingDraft, updateRatingDraft)}
                            </div>
                            {renderRemarksCard(ratingDraft, updateRatingDraft)}
                          </div>
                        )}
                      </div>

                      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "18px" }}>
                        <button
                          onClick={handleSaveRating}
                          disabled={loading}
                          style={{
                            padding: "11px 18px",
                            borderRadius: "8px",
                            border: "none",
                            backgroundColor: "#0f766e",
                            color: "white",
                            cursor: loading ? "not-allowed" : "pointer",
                            fontWeight: "700",
                            opacity: loading ? 0.75 : 1,
                          }}
                        >
                          {loading ? "Saving..." : "SAVE RATING"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Rating History */}
                <div>
                  <h3 style={{ margin: "0 0 16px", color: "#1f2937", fontSize: "18px" }}>
                    Rating History ({ratingEntries.length})
                  </h3>

                  {loading && <SkeletonLoader rows={5} />}

                  {!loading && ratingEntries.length === 0 && (
                    <p style={{ textAlign: "center", color: "#9ca3af", fontStyle: "italic", padding: "50px 0" }}>
                      No ratings recorded yet.
                    </p>
                  )}

                  {!loading && ratingEntries.length > 0 && (
                    <div style={{ overflowX: "auto", borderRadius: "8px", boxShadow: "0 4px 6px -1px rgba(0,0,0,0.1)" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "14px" }}>
                        <thead>
                          <tr style={{ backgroundColor: "#0f766e", color: "white" }}>
                            <th style={{ padding: "14px 16px", textAlign: "left", fontWeight: "600" }}>Date</th>
                            <th style={{ padding: "14px 16px", textAlign: "left", fontWeight: "600" }}>Member Name</th>
                            <th style={{ padding: "14px 16px", textAlign: "left", fontWeight: "600" }}>Rating</th>
                            <th style={{ padding: "14px 16px", textAlign: "left", fontWeight: "600" }}>Referrer Name</th>
                            <th style={{ padding: "14px 16px", textAlign: "left", fontWeight: "600" }}>Rated By</th>
                            <th style={{ padding: "14px 16px", textAlign: "left", fontWeight: "600" }}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ratingEntries.map((note, index) => {
                            const isEditing = editingRatingId === note.id;
                            const isConfirmingDelete = confirmDeleteRatingId === note.id;
                            return (
                              <tr
                                key={note.id}
                                style={{
                                  backgroundColor: isEditing ? "#f0fdfa" : index % 2 === 0 ? "#f9fafb" : "#ffffff",
                                }}
                              >
                                <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb" }}>
                                  {note.date}
                                </td>
                                <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb" }}>
                                  {note.contactPerson}
                                </td>
                                {isEditing ? (
                                  <>
                                    <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb", minWidth: "240px" }}>
                                      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                                        <select
                                          value={editRatingDraft.ratingType}
                                          onChange={(e) => updateEditRatingDraft("ratingType", e.target.value)}
                                          style={{ padding: "8px", borderRadius: "6px", border: "1px solid #99f6e0" }}
                                        >
                                          <option value={RATING_TYPES.boEmployee}>BO Employee</option>
                                          <option value={RATING_TYPES.referrer}>Referrer</option>
                                        </select>

                                        {editRatingDraft.ratingType === RATING_TYPES.workRelated &&
                                          renderEditableStars(editRatingDraft.workRating, (star) => updateEditRatingDraft("workRating", star), 18)}

                                        {editRatingDraft.ratingType === RATING_TYPES.boEmployee && (
                                          <>
                                            {renderRatingCard(editRatingDraft, updateEditRatingDraft, true)}
                                            {renderRemarksCard(editRatingDraft, updateEditRatingDraft, true)}
                                          </>
                                        )}

                                        {editRatingDraft.ratingType === RATING_TYPES.referrer && (
                                          <>
                                            {renderRatingCard(editRatingDraft, updateEditRatingDraft, true)}
                                            {renderRemarksCard(editRatingDraft, updateEditRatingDraft, true)}
                                          </>
                                        )}
                                      </div>
                                    </td>
                                    <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb", minWidth: "150px" }}>
                                      {editRatingDraft.ratingType === RATING_TYPES.referrer ? (
                                        renderReferrerPicker(editRatingDraft, updateEditRatingDraft, true)
                                      ) : (
                                        "-"
                                      )}
                                    </td>
                                    <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb", minWidth: "150px" }}>
                                      <input
                                        type="text"
                                        list="bo-employees-datalist"
                                        value={editRatingDraft.ratedBy}
                                        onChange={(e) => updateEditRatingDraft("ratedBy", e.target.value)}
                                        style={{ width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid #99f6e0" }}
                                      />
                                    </td>
                                  </>
                                ) : (
                                  <>
                                    <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb", minWidth: "190px" }}>
                                      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                                        <div style={{ fontSize: "12px", fontWeight: "700", color: "#374151" }}>
                                          {getRatingTypeLabel(note.ratingType)}
                                        </div>
                                        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                                          {note.blacklisted ? (
                                            renderBlacklistedBadge(true)
                                          ) : (
                                            <>
                                              {note.ratingType === RATING_TYPES.workRelated && renderRatingStars(Number(note.workRating), 16)}
                                              {note.ratingType === RATING_TYPES.referrer && renderRatingStars(Number(note.referrerRating), 16)}
                                              {note.ratingType === RATING_TYPES.boEmployee && renderRatingStars(Number(note.boRating), 16)}
                                            </>
                                          )}
                                          {note.ratingType === RATING_TYPES.notRated && (
                                            <span style={{ fontSize: "13px", color: "#6b7280" }}>Not rated yet</span>
                                          )}
                                        </div>
                                        {note.ratingType === RATING_TYPES.boEmployee && (
                                          <div style={{ fontSize: "12px", color: "#6b7280", whiteSpace: "pre-wrap" }}>{note.boRemarks}</div>
                                        )}
                                        {note.ratingType === RATING_TYPES.referrer && (
                                          <div style={{ fontSize: "12px", color: "#6b7280", whiteSpace: "pre-wrap" }}>{note.referrerRemarks}</div>
                                        )}
                                      </div>
                                    </td>
                                    <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb" }}>
                                      {note.ratingType === RATING_TYPES.referrer ? (
                                        <>
                                          {note.referrerName}
                                          {note.referrerType && (
                                            <div style={{ fontSize: "11px", color: "#64748b", marginTop: "2px" }}>
                                              {note.referrerType === REFERRER_TYPES.employee ? "BO Employee" : "BO Member"}
                                            </div>
                                          )}
                                        </>
                                      ) : "-"}
                                    </td>
                                    <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb" }}>
                                      {note.ratedBy}
                                    </td>
                                  </>
                                )}
                                <td style={{ padding: "12px 16px", verticalAlign: "top", borderBottom: "1px solid #e5e7eb", minWidth: "160px" }}>
                                  {isEditing ? (
                                    <div style={{ display: "flex", gap: "8px" }}>
                                      <button
                                        onClick={saveEditRating}
                                        disabled={loading}
                                        style={{ padding: "6px 14px", backgroundColor: "#16a34a", color: "white", border: "none", borderRadius: "6px", fontWeight: "600", fontSize: "13px", cursor: loading ? "not-allowed" : "pointer" }}
                                      >
                                        Save
                                      </button>
                                      <button
                                        onClick={cancelEditRating}
                                        disabled={loading}
                                        style={{ padding: "6px 14px", backgroundColor: "#e5e7eb", color: "#1f2937", border: "none", borderRadius: "6px", fontWeight: "600", fontSize: "13px", cursor: loading ? "not-allowed" : "pointer" }}
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : isConfirmingDelete ? (
                                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                                      <span style={{ fontSize: "12.5px", color: "#991b1b" }}>Delete this entry?</span>
                                      <div style={{ display: "flex", gap: "8px" }}>
                                        <button
                                          onClick={() => deleteRatingEntry(note.id)}
                                          disabled={loading}
                                          style={{ padding: "6px 14px", backgroundColor: "#dc2626", color: "white", border: "none", borderRadius: "6px", fontWeight: "600", fontSize: "13px", cursor: loading ? "not-allowed" : "pointer" }}
                                        >
                                          Yes
                                        </button>
                                        <button
                                          onClick={() => setConfirmDeleteRatingId(null)}
                                          disabled={loading}
                                          style={{ padding: "6px 14px", backgroundColor: "#e5e7eb", color: "#1f2937", border: "none", borderRadius: "6px", fontWeight: "600", fontSize: "13px", cursor: loading ? "not-allowed" : "pointer" }}
                                        >
                                          No
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div style={{ display: "flex", gap: "8px" }}>
                                      <button
                                        onClick={() => startEditRating(note)}
                                        style={{ padding: "6px 14px", backgroundColor: "#0f766e", color: "white", border: "none", borderRadius: "6px", fontWeight: "600", fontSize: "13px", cursor: "pointer" }}
                                      >
                                        Edit
                                      </button>
                                      <button
                                        onClick={() => setConfirmDeleteRatingId(note.id)}
                                        style={{ padding: "6px 14px", backgroundColor: "#fee2e2", color: "#dc2626", border: "1px solid #fecaca", borderRadius: "6px", fontWeight: "600", fontSize: "13px", cursor: "pointer" }}
                                      >
                                        Delete
                                      </button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="modal-footer" style={{ alignItems: "center" }}>
            <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
              <span style={{ fontSize: "13px", fontWeight: 700, color: "#334155", marginRight: "2px" }}>Tags:</span>
              {memberTags.length === 0 ? (
                <span style={{ fontSize: "13px", color: "#94a3b8" }}>No tags</span>
              ) : (
                <>
                  {(showAllTags ? memberTags : memberTags.slice(0, 3)).map((tag) => (
                    <span
                      key={tag}
                      style={{ padding: "3px 10px", borderRadius: "999px", background: "#f1f6d6", border: "1px solid #d9e49a", color: "#4a5a12", fontSize: "12px", fontWeight: 600, whiteSpace: "nowrap" }}
                    >
                      {tag}
                    </span>
                  ))}
                  {memberTags.length > 3 && (
                    <button
                      type="button"
                      onClick={() => setShowAllTags((open) => !open)}
                      style={{ border: "none", background: "none", padding: "2px 4px", color: "#2563eb", fontSize: "12.5px", fontWeight: 600, cursor: "pointer" }}
                    >
                      {showAllTags ? "See less" : `See more (+${memberTags.length - 3})`}
                    </button>
                  )}
                </>
              )}
            </div>
            <button className="btn-outline" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </>
  );
}


