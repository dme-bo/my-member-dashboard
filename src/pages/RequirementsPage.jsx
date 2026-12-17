// src/pages/RequirementsPage.jsx
import { useState, useEffect, useMemo, Fragment } from "react";
import OdooSearchBar from "../components/OdooSearchBar";
import OdooViewToolbar from "../components/OdooViewToolbar";
import FavoritesMenu from "../components/FavoritesMenu";
import {
  FaUsers,
  FaSearch,
  FaEye,
  FaTrashAlt,
  FaFileExport,
} from "react-icons/fa";
import useTableSort, { sortRows, sortHeaderProps } from "../hooks/useTableSort";
import SortArrow from "../components/SortArrow";
import RecordPager from "../components/RecordPager";
import {
  collection,
  collectionGroup,
  db,
  getDocs,
  getDoc,
  query,
  onSnapshot,
  addDoc,
  serverTimestamp,
  deleteDoc,
  doc,
} from "../firestoreClient";
import Papa from "papaparse";
import { normalizeMemberRecord, getMemberCategory } from "../utils/memberFields";
import SkeletonLoader from "../components/SkeletonLoader";
import TableLoadingSpinner from "../components/TableLoadingSpinner";
import { formatDateDDMMMYYYY, formatDateTimeDDMMMYYYY, formatDateText } from "../utils/dateFormat";
import SelectionActionMenu from "../components/SelectionActionMenu";
import FilterAccordionList from "../components/FilterAccordionList";
import { multiGroupLabels, groupByLabel, nestGroups } from '../utils/multiGroup';
import useCollapsedGroups from '../hooks/useCollapsedGroups';

// Projects run by TCS are shown/filtered as "Temp Staffing" instead of
// "Project" in this dashboard — they still live in `projectsmaster`, only
// their display category changes here.
const TCS_TEMP_STAFFING_COMPANY = "Tata Consultancy Services Pvt Ltd";

const REQUIREMENTS_FAVORITES_KEY = "requirementsPageFavorites";

const REQUIREMENTS_FILTERS = ["All", "Open", "Closed", "Projects", "Recruitment", "Temp Staffing"];

const REQUIREMENTS_GROUP_BY_OPTIONS = [
  { key: "type", label: "Type" },
  { key: "status", label: "Status" },
  { key: "company", label: "Company" },
];

const getTypeLabel = (type) => (type === "project" ? "Project" : type === "tempstaffing" ? "Temp Staffing" : "Job");
const getTypeBadgeColors = (type) =>
  type === "project"
    ? { bg: "#e9d5ff", color: "#6b21a8" }
    : type === "tempstaffing"
    ? { bg: "#fed7aa", color: "#9a3412" }
    : { bg: "#e6eeb0", color: "#0c4a6e" };
const getTypeSolidColor = (type) => (type === "project" ? "#9333ea" : type === "tempstaffing" ? "#ea580c" : "#c2d45e");

// Short summary for table cells: first 3 cities + how many more, instead of
// dumping the full (sometimes 60+ city) list inline. Full list is still
// available via the title tooltip / detail views.
const formatLocationSummary = (location, locationList) => {
  if (!locationList || locationList.length <= 3) return location;
  return `${locationList.slice(0, 3).join(", ")} +${locationList.length - 3} more`;
};

// Full detail views have room to show every city as a wrapped pill list
// instead of one run-together (or truncated) line.
function LocationField({ location, locationList, label = "Location" }) {
  if (!locationList || locationList.length === 0) {
    return (
      <p style={{ fontSize: "16px", color: "#4b5563", marginBottom: "8px" }}>
        <strong>{label}:</strong> {location}
      </p>
    );
  }
  return (
    <div style={{ marginBottom: "8px" }}>
      <p style={{ fontSize: "16px", color: "#4b5563", marginBottom: "8px" }}>
        <strong>{label}:</strong> {locationList.length} cities
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
        {locationList.map((city) => (
          <span
            key={city}
            style={{ padding: "4px 12px", borderRadius: "20px", backgroundColor: "#f1f5f9", color: "#334155", fontSize: "13px", fontWeight: "600" }}
          >
            {city}
          </span>
        ))}
      </div>
    </div>
  );
}

function RequirementCard({ req, allocatedCount, applicantCount, onViewDetails, onViewApplicants }) {
  const typeColors = getTypeBadgeColors(req.type);
  return (
    <div
      style={{
        background: "#fff",
        border: "1px solid #e2e8f0",
        borderRadius: "12px",
        padding: "16px",
        boxShadow: "0 2px 10px rgba(0,0,0,0.05)",
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        opacity: req.status === "completed" ? 0.7 : 1,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
        <span style={{ backgroundColor: typeColors.bg, color: typeColors.color, padding: "4px 12px", borderRadius: "20px", fontSize: "12px", fontWeight: 600 }}>
          {getTypeLabel(req.type)}
        </span>
        <span
          style={{
            backgroundColor: req.status === "active" ? "#dcfce7" : "#fee2e2",
            color: req.status === "active" ? "#166534" : "#991b1b",
            padding: "4px 12px",
            borderRadius: "20px",
            fontSize: "12px",
            fontWeight: 600,
          }}
        >
          {req.status === "active" ? "Open" : "Closed"}
        </span>
      </div>
      <div style={{ fontWeight: 700, fontSize: "15px", color: "#1f2937" }} title={req.title}>{req.title}</div>
      <div style={{ fontSize: "13px", color: "#4b5563" }}>{req.company}</div>
      <div style={{ fontSize: "12.5px", color: "#6b7280" }} title={req.location}>
        {formatLocationSummary(req.location, req.locationList)}
      </div>
      {req.salary && <div style={{ fontSize: "12.5px", color: "#6b7280" }}>{req.salary}</div>}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "6px" }}>
        <span style={{ fontSize: "12.5px", color: "#10b981", fontWeight: 600 }}>{allocatedCount} allocated</span>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onViewApplicants(); }}
          title={applicantCount > 0 ? `View ${applicantCount} applicant${applicantCount !== 1 ? "s" : ""}` : "No applicants yet"}
          style={{
            background: applicantCount > 0 ? "#f1f6d6" : "transparent",
            border: applicantCount > 0 ? "1.5px solid #c2d45e" : "1.5px solid #e2e8f0",
            borderRadius: "20px",
            color: applicantCount > 0 ? "#c2d45e" : "#94a3b8",
            fontWeight: 700,
            fontSize: "13px",
            padding: "2px 12px",
            cursor: "pointer",
          }}
        >
          {applicantCount} applicants
        </button>
      </div>
      <button
        type="button"
        onClick={onViewDetails}
        style={{ marginTop: "4px", padding: "8px", backgroundColor: "#c2d45e", color: "#243014", border: "none", borderRadius: "8px", cursor: "pointer", fontSize: "13px", fontWeight: 600 }}
      >
        View Details
      </button>
    </div>
  );
}

// [{ city, count }] sorted by name; blanks counted as "No city".
const cityCounts = (cities) => {
  const counts = new Map();
  cities.forEach((city) => {
    const key = city || "";
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  return [...counts]
    .map(([city, count]) => ({ city, count }))
    .sort((a, b) => (a.city === "" ? 1 : b.city === "" ? -1 : a.city.localeCompare(b.city)));
};

// City filter value meaning "the cities that match the page search".
const SEARCH_CITIES = "__search__";
const normCity = (city) => String(city || "").trim().toLowerCase();

// "City: [All cities (12) ▾]" filter used inside the requirement popups.
function CityFilterSelect({ options, value, onChange, total, label = "City", searchOption = null }) {
  if (options.length < 2 && !searchOption) return null; // nothing to filter with a single city
  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: "8px", fontSize: "13px", fontWeight: 600, color: "#334155" }}>
      {label}:
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{ padding: "7px 10px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff", fontSize: "13px", minWidth: "190px", cursor: "pointer" }}
      >
        <option value="">All cities ({total})</option>
        {searchOption && <option value={SEARCH_CITIES}>{searchOption.label} ({searchOption.count})</option>}
        {options.map(({ city, count }) => (
          <option key={city || "__none"} value={city}>{city || "No city"} ({count})</option>
        ))}
      </select>
    </label>
  );
}

const formatAllocationRange = ({ from, to }) => {
  const fmt = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  return from === to ? `on ${fmt(from)}` : `${fmt(from)} – ${fmt(to)}`;
};

export default function RequirementsPage({ memberRecords: propMembers = [], membersLoading: propLoading = false }) {
  const [requirementsData, setRequirementsData] = useState([]);
  const [members, setMembers] = useState([]);
  const [filteredMembers, setFilteredMembers] = useState([]);
  const [selectedReq, setSelectedReq] = useState(null);
  const [allocationTitleFilter, setAllocationTitleFilter] = useState("");
  const [allocationCompanyFilter, setAllocationCompanyFilter] = useState("");
  // Report deep link (CV Recommended): ?allocatedFrom=YYYY-MM-DD&allocatedTo=YYYY-MM-DD
  // opens the All Allocated Members popup showing only allocations made in that range.
  const [allocationDateRange, setAllocationDateRange] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const from = params.get("allocatedFrom");
    return from ? { from, to: params.get("allocatedTo") || from } : null;
  });
  const [allAllocations, setAllAllocations] = useState([]);
  const [allocatedCounts, setAllocatedCounts] = useState({});
  // Deep-link support (e.g. from the daily report email): ?filter=Recruitment,
  // ?filter=Projects or ?filter=Temp Staffing pre-selects that tab.
  const [activeFilter, setActiveFilter] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get("filter");
    return REQUIREMENTS_FILTERS.includes(requested) ? requested : "All";
  });
  // ?status=open (report links) shows only open requirements, on top of ?filter=<type>.
  const [openOnly, setOpenOnly] = useState(
    () => (new URLSearchParams(window.location.search).get("status") || "").toLowerCase() === "open"
  );
  const [requirementsSearchTerm, setRequirementsSearchTerm] = useState("");
  const { sort: reqSort, toggleSort: toggleReqSort } = useTableSort({ key: "postedOn", dir: "desc" });
  const [groupBy, setGroupBy] = useState(null);
  const [titleFilter, setTitleFilter] = useState([]);
  const { collapsedGroups, toggleGroupCollapsed } = useCollapsedGroups(groupBy);
  const [kanbanView, setKanbanView] = useState("list");

  // Modals state
  const [showJobModal, setShowJobModal] = useState(false);
  const [showAllocateModal, setShowAllocateModal] = useState(false);
  const [showStatsModal, setShowStatsModal] = useState(false);
  const [statsModalType, setStatsModalType] = useState("");
  const [showMemberDetailModal, setShowMemberDetailModal] = useState(false);
  const [showAllocatedMembersModal, setShowAllocatedMembersModal] = useState(false);
  const [showAllAllocationsModal, setShowAllAllocationsModal] = useState(
    () => new URLSearchParams(window.location.search).has("allocatedFrom")
  );
  const [showDeleteConfirmModal, setShowDeleteConfirmModal] = useState(false);
  const [allocationToDelete, setAllocationToDelete] = useState(null);

  // Applicants modal state
  const [showApplicantsModal, setShowApplicantsModal] = useState(false);
  const [applicantsReq, setApplicantsReq] = useState(null);
  const [applicants, setApplicants] = useState([]);
  const [applicantsLoading, setApplicantsLoading] = useState(false);
  const [selectedApplicant, setSelectedApplicant] = useState(null);
  // City filters inside the Allocated Members and Applicants popups ("" = all cities)
  const [allocatedCityFilter, setAllocatedCityFilter] = useState("");
  const [applicantsCityFilter, setApplicantsCityFilter] = useState("");
  const [applicantCounts, setApplicantCounts] = useState({});
  const [applicantCitiesByReq, setApplicantCitiesByReq] = useState({}); // reqId -> [applied city (lowercase)]
  const [selectedMemberIds, setSelectedMemberIds] = useState([]);
  const [selectedMember, setSelectedMember] = useState(null);
  // Member-detail pager: the list the popup was opened from ({ list, index }),
  // snapshotted at click time. Rows can repeat a member (one row per
  // allocation) or lack an id (fallback records), so it moves by position.
  const [memberDetailNav, setMemberDetailNav] = useState(null);
  const [allocationCity, setAllocationCity] = useState("");
  const [showCityPickerModal, setShowCityPickerModal] = useState(false);
  const [pickedCity, setPickedCity] = useState("");

  // Member filters
  const [memberSearchTerm, setMemberSearchTerm] = useState("");
  const [genderFilter, setGenderFilter] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [cityFilter, setCityFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [serviceFilter, setServiceFilter] = useState("");
  const [rankFilter, setRankFilter] = useState("");
  const [levelFilter, setLevelFilter] = useState("");

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSizeAllocate, setPageSizeAllocate] = useState(100);
  const [requirementsCurrentPage, setRequirementsCurrentPage] = useState(1);
  const [requirementsPageSize, setRequirementsPageSize] = useState(100);
  const [selectedReqIds, setSelectedReqIds] = useState([]);
  const [reqFavorites, setReqFavorites] = useState(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(REQUIREMENTS_FAVORITES_KEY) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(REQUIREMENTS_FAVORITES_KEY, JSON.stringify(reqFavorites));
    } catch {
      /* storage unavailable */
    }
  }, [reqFavorites]);

  // Toast & loading
  const [toast, setToast] = useState({ show: false, message: "", type: "success" });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Prevent body scroll when any modal is open
  useEffect(() => {
    const isAnyModalOpen =
      showJobModal ||
      showAllocateModal ||
      showStatsModal ||
      showMemberDetailModal ||
      showAllocatedMembersModal ||
      showAllAllocationsModal ||
      showDeleteConfirmModal ||
      showApplicantsModal;

    if (isAnyModalOpen) {
      document.body.style.overflow = "hidden";
      document.body.style.paddingRight = "17px"; // Prevent layout shift
    } else {
      document.body.style.overflow = "";
      document.body.style.paddingRight = "";
    }

    return () => {
      document.body.style.overflow = "";
      document.body.style.paddingRight = "";
    };
  }, [
    showJobModal,
    showAllocateModal,
    showStatsModal,
    showMemberDetailModal,
    showAllocatedMembersModal,
    showAllAllocationsModal,
    showDeleteConfirmModal,
    showApplicantsModal,
  ]);

  /* FETCH REQUIREMENTS */
  useEffect(() => {
    const fetchRequirements = async () => {
      try {
        setLoading(true);
        const jobsQuery = query(collection(db, "jobsmaster"));
        const jobsSnapshot = await getDocs(jobsQuery);
        const jobs = jobsSnapshot.docs.map((doc) => ({
          id: doc.id,
          collection: "jobsmaster",
          type: "job",
          ...doc.data(),
        }));

        const projectsQuery = query(collection(db, "projectsmaster"));
        const projectsSnapshot = await getDocs(projectsQuery);
        const projects = projectsSnapshot.docs.map((doc) => ({
          id: doc.id,
          collection: "projectsmaster",
          type: "project",
          ...doc.data(),
        }));

        const combined = [...jobs, ...projects];

        // Most postings have a single location string, but some projects list
        // dozens of cities as an array — React renders array children with no
        // separator at all, which is what produced the unreadable run-together
        // blob. Join it into a readable string and keep the raw list too, so
        // the table/modals can show a short summary and the allocate flow can
        // ask which specific city a member is being allocated to.
        const resolveLocation = (raw) => {
          const list = Array.isArray(raw) ? raw.map((c) => String(c).trim()).filter(Boolean) : null;
          if (list && list.length > 0) {
            return { location: list.join(", "), locationList: list };
          }
          return { location: raw || "Location not specified", locationList: null };
        };

        const transformed = combined.map((item) => {
          let title, jd, salary, location, locationList, company, logo, postedOn, status, benefits;
          let displayType = item.type;
          if (item.type === "job") {
            const min = item.job_salaryrange_minimum ?? 0;
            const max = item.job_salaryrange_maximum ?? 0;
            salary = "Not disclosed";
            if (min > 0 && max > 0) {
              const minLPA = (min * 12) / 100000;
              const maxLPA = (max * 12) / 100000;
              salary = `₹${minLPA.toFixed(1)} - ₹${maxLPA.toFixed(1)} LPA`;
            } else if (min > 0) {
              salary = `₹${min.toLocaleString()}/month`;
            }
            title = item.job_title ?? "Untitled Job";
            jd = item.job_roleandresponsibilities ?? "No description available.";
            ({ location, locationList } = resolveLocation(item.job_city ?? item.job_location));
            company = item.job_company ?? "—";
            logo = item.job_logo ?? null;
            postedOn = item.job_postedon ?? "—";
            benefits = item.job_otherbenefits ?? null;
            status = item.job_status === "Open" && item.job_isdraft === false ? "active" : "completed";
          } else {
            title = item.project_title ?? "Untitled Project";
            jd = item.project_description ?? "No description available.";
            salary = "Volunteer / Stipend-based";
            ({ location, locationList } = resolveLocation(item.project_location ?? item.project_city));
            company = item.project_company ?? "—";
            logo = item.project_company_logo ?? null;
            postedOn = item.project_postedon ?? "—";
            benefits = item.project_benefit ?? null;
            // Live projects use status "Active" or "Open" (same rule as the daily/weekly report).
            status = ["active", "open"].includes(String(item.project_status || "").trim().toLowerCase()) && item.project_isdraft !== true
              ? "active"
              : "completed";
            if (String(item.project_company || "").trim() === TCS_TEMP_STAFFING_COMPANY) {
              displayType = "tempstaffing";
            }
          }
          return {
            id: item.id,
            collection: item.collection,
            type: displayType,
            title,
            jd,
            salary,
            location,
            locationList,
            company,
            logo,
            benefits,
            postedOn,
            status,
          };
        });

        transformed.sort((a, b) => {
          const parseDate = (dateStr) => {
            if (!dateStr || dateStr === "—") return new Date(0);
            const [d, m, y] = dateStr.split("-");
            return new Date(`${y}-${m}-${d}`);
          };
          return parseDate(b.postedOn) - parseDate(a.postedOn);
        });

        setRequirementsData(transformed);
      } catch (err) {
        console.error("Error fetching requirements:", err);
        setError("Failed to load jobs and projects.");
      } finally {
        setLoading(false);
      }
    };

    fetchRequirements();
  }, []);

  /* FETCH ALL ALLOCATIONS */
  useEffect(() => {
    const unsubscribe = onSnapshot(collection(db, "allocations"), (snapshot) => {
      const allocs = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      }));
      setAllAllocations(allocs);

      const counts = {};
      allocs.forEach((alloc) => {
        counts[alloc.jobId] = (counts[alloc.jobId] || 0) + 1;
      });
      setAllocatedCounts(counts);
    });

    return () => unsubscribe();
  }, []);

  /* ALLOCATED MEMBERS FOR SELECTED REQ — derived from allAllocations above,
     which already polls every allocation. A second onSnapshot here just for
     this subset duplicated that same full/filtered read every 10s for no new
     data, so it's filtered client-side instead. */
  const allocatedMembers = useMemo(() => {
    if (!selectedReq) return [];
    return allAllocations.filter((alloc) => alloc.jobId === selectedReq.id);
  }, [allAllocations, selectedReq]);

  /* FETCH MEMBERS — use pre-loaded data from App.jsx if available, otherwise fetch own copy */
  useEffect(() => {
    if (propMembers.length > 0) {
      // Re-use already-loaded records: no extra Firebase read needed
      setMembers(propMembers);
      setFilteredMembers(propMembers);
      return;
    }
    if (propLoading) return; // parent is still loading, wait for the effect below

    const fetchMembers = async () => {
      try {
        const q = query(collection(db, "users"));
        const snapshot = await getDocs(q);
        const membersList = snapshot.docs.map((doc) => ({
          id: doc.id,
          name: doc.data().name || doc.data().displayName || `${doc.data().full_name || ""}`.trim() || "Unnamed",
          email: doc.data().email || "—",
          phone: doc.data().phone || doc.data().mobile || doc.data().phone_number || "—",
          designation: doc.data().designation || doc.data().role || "—",
          gender: doc.data().gender || "",
          state: doc.data().state || "",
          city: doc.data().city || "",
          category: doc.data().category || doc.data().organization || "",
          service: doc.data().service || "",
          rank: doc.data().rank || "",
          level: doc.data().level || "",
          ...normalizeMemberRecord(doc.data()),
        })).filter((member) => member.hasDisplayName !== false); // same rule as App.jsx: no empty / "No Name" display_name
        setMembers(membersList);
        setFilteredMembers(membersList);
      } catch (err) {
        console.error("Error fetching members:", err);
      }
    };
    fetchMembers();
  }, []);

  // Sync when parent's progressive load brings in more members
  useEffect(() => {
    if (propMembers.length > members.length) {
      setMembers(propMembers);
      // Don't reset filteredMembers here to preserve any active filters
    }
  }, [propMembers.length]);

  /* UNIQUE FILTER VALUES */
  const uniqueStates = useMemo(() => [...new Set(members.map((m) => m.state).filter(Boolean))].sort(), [members]);
  const uniqueCities = useMemo(() => [...new Set(members.map((m) => m.city).filter(Boolean))].sort(), [members]);
  const uniqueCategories = useMemo(() => [...new Set(members.map((m) => getMemberCategory(m)).filter(Boolean))].sort(), [members]);
  const uniqueServices = useMemo(() => [...new Set(members.map((m) => m.service).filter(Boolean))].sort(), [members]);
  const uniqueRanks = useMemo(() => [...new Set(members.map((m) => m.rank).filter(Boolean))].sort(), [members]);
  const uniqueLevels = useMemo(() => [...new Set(members.map((m) => m.level).filter(Boolean))].sort(), [members]);

  /* MEMBER FILTERING */
  useEffect(() => {
    let filtered = members;
    if (memberSearchTerm.trim()) {
      const term = memberSearchTerm.toLowerCase();
      filtered = filtered.filter(
        (m) =>
          m.name?.toLowerCase().includes(term) ||
          m.email?.toLowerCase().includes(term) ||
          m.phone?.includes(term) ||
          m.designation?.toLowerCase().includes(term)
      );
    }
    if (genderFilter) filtered = filtered.filter((m) => m.gender?.toLowerCase() === genderFilter.toLowerCase());
    if (stateFilter) filtered = filtered.filter((m) => m.state === stateFilter);
    if (cityFilter) filtered = filtered.filter((m) => m.city === cityFilter);
    if (categoryFilter) filtered = filtered.filter((m) => getMemberCategory(m) === categoryFilter);
    if (serviceFilter) filtered = filtered.filter((m) => m.service === serviceFilter);
    if (rankFilter) filtered = filtered.filter((m) => m.rank === rankFilter);
    if (levelFilter) filtered = filtered.filter((m) => m.level === levelFilter);

    setFilteredMembers(filtered);
    setCurrentPage(1);
  }, [memberSearchTerm, genderFilter, stateFilter, cityFilter, categoryFilter, serviceFilter, rankFilter, levelFilter, members]);

  /* FILTERED REQUIREMENTS (for table) */
  const titleOptions = useMemo(
    () => Array.from(new Set(requirementsData.map((r) => r.title).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [requirementsData]
  );

  const filteredRequirements = useMemo(() => {
    let list = requirementsData;
    if (titleFilter.length) list = list.filter((r) => titleFilter.includes(r.title));
    if (openOnly) list = list.filter((r) => r.status === "active");
    if (activeFilter === "All") return list;
    if (activeFilter === "Open") return list.filter((r) => r.status === "active");
    if (activeFilter === "Closed") return list.filter((r) => r.status === "completed");
    if (activeFilter === "Projects") return list.filter((r) => r.type === "project");
    if (activeFilter === "Recruitment") return list.filter((r) => r.type === "job");
    if (activeFilter === "Temp Staffing") return list.filter((r) => r.type === "tempstaffing");
    return list;
  }, [requirementsData, activeFilter, titleFilter, openOnly]);

  /* FILTERED REQUIREMENTS FOR STATS (same logic) */
  const filteredStatsRequirements = filteredRequirements;

  /* STATS - now dynamic based on current filter */
  const stats = useMemo(() => {
    const list = filteredStatsRequirements;

    const active = list.filter((r) => r.status === "active").length;
    const completed = list.filter((r) => r.status === "completed").length;
    const total = list.length;

    // Only count allocations for requirements that are currently visible
    const relevantRequirementIds = new Set(list.map((r) => r.id));
    const totalAllocated = allAllocations
      .filter((alloc) => relevantRequirementIds.has(alloc.jobId))
      .length;

    return {
      total,
      active,
      completed,
      totalAllocated,
    };
  }, [filteredStatsRequirements, allAllocations]);

  /* FILTERED ALLOCATIONS FOR THE "ALL ALLOCATIONS" MODAL — shared by the table
     and the Excel export button so both reflect the same title/company filters. */
  const filteredAllAllocations = useMemo(() => {
    let filtered = allAllocations;
    if (allocationDateRange) {
      const start = new Date(`${allocationDateRange.from}T00:00:00`).getTime();
      const end = new Date(`${allocationDateRange.to}T23:59:59.999`).getTime();
      filtered = filtered.filter((a) => {
        const at = a.allocatedAt?.toDate ? a.allocatedAt.toDate().getTime() : new Date(a.allocatedAt).getTime();
        return Number.isFinite(at) && at >= start && at <= end;
      });
    }
    if (allocationTitleFilter) {
      const term = allocationTitleFilter.toLowerCase();
      filtered = filtered.filter((a) => {
        const job = requirementsData.find((j) => j.id === a.jobId);
        return job?.title?.toLowerCase().includes(term);
      });
    }
    if (allocationCompanyFilter) {
      const term = allocationCompanyFilter.toLowerCase();
      filtered = filtered.filter((a) => {
        const job = requirementsData.find((j) => j.id === a.jobId);
        return job?.company?.toLowerCase().includes(term);
      });
    }
    return filtered;
  }, [allAllocations, requirementsData, allocationTitleFilter, allocationCompanyFilter, allocationDateRange]);

  /* Member record shown for each allocation row (falls back to the name/phone
     saved on the allocation). Shared by the rows and the member-detail pager. */
  const allocatedMemberRecords = useMemo(
    () =>
      allocatedMembers.map(
        (alloc) =>
          members.find((m) => m.id === alloc.userId) || {
            name: alloc.name || "Unknown Member",
            email: "—",
            phone: alloc.phone,
            designation: "—",
          }
      ),
    [allocatedMembers, members]
  );
  // Allocated Members popup rows with their city (the city allocated for, else the member's city).
  const allocatedRows = useMemo(
    () =>
      allocatedMembers.map((alloc, index) => {
        const member = allocatedMemberRecords[index];
        return { alloc, member, city: String(alloc.city || member?.city || "").trim() };
      }),
    [allocatedMembers, allocatedMemberRecords]
  );
  const allocatedCityOptions = useMemo(() => cityCounts(allocatedRows.map((row) => row.city)), [allocatedRows]);
  const selectedReqCities = useMemo(
    () => {
      const term = requirementsSearchTerm.trim().toLowerCase();
      if (!term || !(selectedReq?.locationList?.length > 1)) return null;
      const hits = selectedReq.locationList.filter((city) => normCity(city).includes(term));
      return hits.length ? new Set(hits.map(normCity)) : null;
    },
    [selectedReq, requirementsSearchTerm]
  );
  const visibleAllocatedRows = useMemo(
    () =>
      allocatedCityFilter === SEARCH_CITIES
        ? allocatedRows.filter((row) => selectedReqCities?.has(normCity(row.city)))
        : allocatedCityFilter
          ? allocatedRows.filter((row) => row.city === allocatedCityFilter)
          : allocatedRows,
    [allocatedRows, allocatedCityFilter, selectedReqCities]
  );
  const allocatedSearchOption = selectedReqCities
    ? { label: `Matching “${requirementsSearchTerm.trim()}”`, count: allocatedRows.filter((row) => selectedReqCities.has(normCity(row.city))).length }
    : null;
  const visibleAllocatedMembers = useMemo(() => visibleAllocatedRows.map((row) => row.member), [visibleAllocatedRows]);

  // Applicants popup: the city applied for, else the member's city.
  const applicantCityOf = (app) =>
    String(app.applied_city || app.profile?.city || members.find((m) => m.id === app.userId)?.city || "").trim();
  const applicantCityOptions = useMemo(
    () => cityCounts(applicants.map(applicantCityOf)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [applicants, members]
  );
  const applicantsReqCities = (() => {
    const term = requirementsSearchTerm.trim().toLowerCase();
    if (!term || !(applicantsReq?.locationList?.length > 1)) return null;
    const hits = applicantsReq.locationList.filter((city) => normCity(city).includes(term));
    return hits.length ? new Set(hits.map(normCity)) : null;
  })();
  const visibleApplicants =
    applicantsCityFilter === SEARCH_CITIES
      ? applicants.filter((app) => applicantsReqCities?.has(normCity(applicantCityOf(app))))
      : applicantsCityFilter
        ? applicants.filter((app) => applicantCityOf(app) === applicantsCityFilter)
        : applicants;
  const applicantsSearchOption = applicantsReqCities
    ? { label: `Matching “${requirementsSearchTerm.trim()}”`, count: applicants.filter((app) => applicantsReqCities.has(normCity(applicantCityOf(app)))).length }
    : null;

  const allAllocationMemberRecords = useMemo(
    () =>
      filteredAllAllocations.map(
        (alloc) =>
          members.find((m) => m.id === alloc.userId) || {
            name: alloc.name || "Unknown",
            phone: alloc.phone || "—",
          }
      ),
    [filteredAllAllocations, members]
  );

  const openMemberDetail = (list, index) => {
    setSelectedMember(list[index]);
    setMemberDetailNav({ list, index });
    setShowMemberDetailModal(true);
  };
  const goToMemberDetail = (index) => {
    if (!memberDetailNav || index < 0 || index >= memberDetailNav.list.length) return;
    setSelectedMember(memberDetailNav.list[index]);
    setMemberDetailNav({ list: memberDetailNav.list, index });
  };

  /* LOCATION FOCUS — when the search text matches cities of a multi-city
     requirement, its applicant / allocation counts (and the lists opened from
     it) cover only those cities. Single-city requirements are unaffected. */
  const locationTerm = requirementsSearchTerm.trim().toLowerCase();
  const matchedCitiesFor = (req) => {
    if (!locationTerm || !req || !(req.locationList?.length > 1)) return null;
    const hits = req.locationList.filter((city) => normCity(city).includes(locationTerm));
    return hits.length ? new Set(hits.map(normCity)) : null;
  };
  const allocatedCountFor = (req) => {
    const cities = matchedCitiesFor(req);
    if (!cities) return allocatedCounts[req.id] || 0;
    return allAllocations.filter((alloc) => alloc.jobId === req.id && cities.has(normCity(alloc.city))).length;
  };
  const applicantCountFor = (req) => {
    const cities = matchedCitiesFor(req);
    if (!cities) return applicantCounts[req.id] || 0;
    return (applicantCitiesByReq[req.id] || []).filter((city) => cities.has(city)).length;
  };
  const locationFocusActive = Boolean(locationTerm) && requirementsData.some((req) => matchedCitiesFor(req));

  /* SEARCH + SORT + PAGINATED REQUIREMENTS */
  const displayedRequirements = useMemo(() => {
    let list = filteredRequirements.filter((r) => {
      const term = requirementsSearchTerm.toLowerCase();
      return (
        r.title.toLowerCase().includes(term) ||
        r.company.toLowerCase().includes(term) ||
        r.location.toLowerCase().includes(term) ||
        r.salary.toLowerCase().includes(term) ||
        r.postedOn.toLowerCase().includes(term)
      );
    });

    const parseDate = (dateStr) => {
      if (!dateStr || dateStr === "—") return 0;
      const [d, m, y] = dateStr.split("-");
      const t = new Date(`${y}-${m}-${d}`).getTime();
      return Number.isNaN(t) ? null : t;
    };
    list = sortRows(list, reqSort, {
      postedOn: (r) => parseDate(r.postedOn),
      type: (r) => getTypeLabel(r.type),
      title: (r) => r.title,
      company: (r) => r.company,
      location: (r) => r.location,
      salary: (r) => r.salary,
      allocated: (r) => allocatedCountFor(r),
      applicants: (r) => applicantCountFor(r),
      status: (r) => (r.status === "active" ? "Open" : "Closed"),
    });

    const start = (requirementsCurrentPage - 1) * requirementsPageSize;
    return list.slice(start, start + requirementsPageSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredRequirements, requirementsSearchTerm, reqSort, allocatedCounts, applicantCounts, applicantCitiesByReq, allAllocations, requirementsCurrentPage, requirementsPageSize]);

  const handleReqSort = (key) => {
    toggleReqSort(key);
    setRequirementsCurrentPage(1);
  };

  const requirementsTotalPages = Math.ceil(filteredRequirements.length / requirementsPageSize);

  // Grouping is applied within the current page's rows (not virtualized),
  // matching the same pattern used on Recruitment/Projects/TempStaff pages.
  const groupedRequirements = useMemo(() => {
    if (!groupBy) return null;
    const getLabel = (req, groupBy) => {
      if (groupBy === "type") return getTypeLabel(req.type);
      if (groupBy === "status") return req.status === "active" ? "Open" : "Closed";
      if (groupBy === "company") return req.company && req.company.trim() ? req.company.trim() : "Unspecified";
      return "Unspecified";
    };
    const groups = new Map();
    for (const req of displayedRequirements) {
      for (const label of multiGroupLabels(req, groupBy, getLabel)) {
        if (!groups.has(label)) groups.set(label, []);
        groups.get(label).push(req);
      }
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [groupBy, displayedRequirements]);

  // Job-details pager: the current page in on-screen order (grouped order when
  // grouping is on — a requirement in several groups counts once).
  const jobNavRequirements = useMemo(() => {
    if (!groupedRequirements) return displayedRequirements;
    const seen = new Set();
    const list = [];
    for (const [, items] of groupedRequirements) {
      for (const req of items) {
        if (seen.has(req.id)) continue;
        seen.add(req.id);
        list.push(req);
      }
    }
    return list;
  }, [groupedRequirements, displayedRequirements]);
  const jobNavIndex = selectedReq ? jobNavRequirements.findIndex((req) => req.id === selectedReq.id) : -1;
  const goToJobDetails = (index) => {
    const next = jobNavRequirements[index];
    if (!next) return;
    setSelectedReq(next);
    setShowJobModal(true);
  };

  const renderRequirementRow = (req) => {
    const liveCount = allocatedCountFor(req);
    const appCount = applicantCountFor(req);
    return (
      <tr key={req.id} className={selectedReqIds.includes(req.id) ? "req-row is-selected" : "req-row"}>
        <td className="req-td">
          <input
            className="req-cb"
            type="checkbox"
            aria-label={`Select ${req.title}`}
            checked={selectedReqIds.includes(req.id)}
            onChange={(e) =>
              setSelectedReqIds((prev) => (e.target.checked ? [...prev, req.id] : prev.filter((id) => id !== req.id)))
            }
          />
        </td>
        <td className="req-td">
          <span className="req-type">{getTypeLabel(req.type)}</span>
        </td>
        <td className="req-td">
          <span className="req-trunc" title={req.title}>{req.title}</span>
        </td>
        <td className="req-td">
          <span className="req-trunc" title={req.company}>{req.company}</span>
        </td>
        <td className="req-td">
          <span className="req-trunc" title={req.location}>{formatLocationSummary(req.location, req.locationList)}</span>
        </td>
        <td className="req-td req-num">{req.salary}</td>
        <td className="req-td req-num">{liveCount}</td>
        <td className="req-td req-num">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); fetchApplicants(req); }}
            title={appCount > 0 ? `View ${appCount} applicant${appCount !== 1 ? "s" : ""}` : "No applicants yet"}
            className="req-count-pill"
          >
            {appCount}
          </button>
        </td>
        <td className="req-td">
          <span className={req.status === "active" ? "req-open" : "req-closed"}>
            {req.status === "active" ? "Open" : "Closed"}
          </span>
        </td>
        <td className="req-td">
          <button
            type="button"
            className="req-act"
            onClick={() => {
              setSelectedReq(req);
              setShowJobModal(true);
            }}
          >
            View Details
          </button>
        </td>
      </tr>
    );
  };

  /* FETCH APPLICANT COUNTS — 2 collection-group reads total, runs once on mount */
  useEffect(() => {
    const loadCounts = async () => {
      try {
        const counts = {};
        const cities = {};
        const addApplicant = (d) => {
          const id = d.id; // document ID is the job / project ID
          counts[id] = (counts[id] || 0) + 1;
          (cities[id] = cities[id] || []).push(normCity(d.data()?.applied_city));
        };

        // jobs_applied: document ID = job ID (e.g. users/{uid}/jobs_applied/JzFVwQp)
        const jobSnap = await getDocs(collectionGroup(db, "jobs_applied"));
        jobSnap.docs.forEach(addApplicant);

        // projects_applied: document ID = project ID (same pattern)
        const projSnap = await getDocs(collectionGroup(db, "projects_applied"));
        projSnap.docs.forEach(addApplicant);
        setApplicantCounts(counts);
        setApplicantCitiesByReq(cities);
      } catch (err) {
        console.error("Error loading applicant counts:", err);
      }
    };

    void loadCounts();
  }, []);

  const fetchApplicants = async (req) => {
    setApplicantsReq(req);
    setApplicants([]);
    setApplicantsCityFilter(matchedCitiesFor(req) ? SEARCH_CITIES : "");
    setSelectedApplicant(null);
    setApplicantsLoading(true);
    setShowApplicantsModal(true);
    try {
      // Structure: users/{uid}/job_applied/{jobId} or users/{uid}/projects_applied/{projectId}
      // The document ID itself is the job/project ID
      const subcol = req.type === "project" || req.type === "tempstaffing" ? "projects_applied" : "jobs_applied";

      const snap = await getDocs(collectionGroup(db, subcol));
      const results = snap.docs.filter((d) => d.id === req.id).map((d) => {
        let parsedForm = {};
        try { parsedForm = JSON.parse(d.data().application_form_json || "{}"); } catch {}
        const userId = d.ref.parent?.parent?.id ?? null;
        return {
          id: userId ?? d.ref.path,  // unique per applicant: user's document ID
          _key: d.ref.path,
          userId,
          applied_at: d.data().applied_at,
          ...d.data(),
          parsedForm,
        };
      });
      results.sort((a, b) => (b.applied_at?.seconds ?? 0) - (a.applied_at?.seconds ?? 0));

      // The ~12k-record "users" list (`members`) can still be mid-load when this
      // modal is opened, so matching against it alone often misses and falls
      // back to showing the raw uid. Resolve each applicant's own user doc
      // directly instead — fast (one doc each) and correct regardless of
      // whether the full member list has finished loading.
      await Promise.all(
        results.map(async (app) => {
          const memberMatch = members.find((m) => m.id === app.userId);
          const form = app.parsedForm ?? {};
          const hasName = !!(form.personalInfo?.fullName || memberMatch?.name);
          const hasEmail = !!(form.personalInfo?.email || memberMatch?.email);
          const hasPhone = !!(form.personalInfo?.phone || memberMatch?.phone);
          app.profile = memberMatch || null;
          if ((hasName && hasEmail && hasPhone) || !app.userId) return;
          try {
            const userSnap = await getDoc(doc(db, "users", app.userId));
            if (userSnap.exists()) {
              app.profile = { id: app.userId, ...normalizeMemberRecord(userSnap.data()) };
            }
          } catch (err) {
            console.error(`Error fetching profile for applicant ${app.userId}:`, err);
          }
        })
      );

      setApplicants(results);
    } catch (err) {
      console.error("Error fetching applicants:", err);
    } finally {
      setApplicantsLoading(false);
    }
  };

  const handleStatClick = (type) => {
    if (type === "allocated") {
      setShowAllAllocationsModal(true);
    } else {
      setStatsModalType(type);
      setShowStatsModal(true);
    }
  };

  /* PAGINATION FOR MEMBERS */
  const paginatedMembers = useMemo(() => {
    const start = (currentPage - 1) * pageSizeAllocate;
    return filteredMembers.slice(start, start + pageSizeAllocate);
  }, [filteredMembers, currentPage, pageSizeAllocate]);

  const totalPages = Math.ceil(filteredMembers.length / pageSizeAllocate);

  const showToast = (message, type = "success") => {
    setToast({ show: true, message, type });
    setTimeout(() => setToast({ show: false, message: "", type: "success" }), 4000);
  };

  // Action → Export: only the ticked rows.
  const exportSelectedToCSV = () => {
    const rows = filteredRequirements.filter((r) => selectedReqIds.includes(r.id));
    const csvData = rows.map((req) => ({
      Type: getTypeLabel(req.type),
      Title: req.title,
      Company: req.company,
      Location: req.location,
      Compensation: req.salary,
      Allocated: allocatedCountFor(req),
      Status: req.status === "active" ? "Open" : "Closed",
      PostedOn: formatDateText(req.postedOn, "—"),
    }));
    const csv = Papa.unparse(csvData);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "requirements.csv";
    link.click();
  };

  // Excel (not CSV) so Excel doesn't mangle long phone numbers into
  // scientific notation or garble the "—" placeholder via encoding guesses —
  // same approach already used for exports on the Members/Projects/etc pages.
  const exportApplicantsToXLSX = async () => {
    const dataToExport = applicants.map((app, idx) => {
      const form = app.parsedForm ?? {};
      const profile = app.profile ?? members.find((m) => m.id === app.userId) ?? null;
      const location = [profile?.city, profile?.state].filter(Boolean).join(", ") || form.personalInfo?.location || "—";
      const appliedAt = app.applied_at?.toDate
        ? formatDateDDMMMYYYY(app.applied_at)
        : "—";
      return {
        "Sr No": idx + 1,
        Name: form.personalInfo?.fullName || profile?.name || app.userId || "—",
        Email: form.personalInfo?.email || profile?.email || "—",
        Mobile: form.personalInfo?.phone || profile?.phone || "—",
        Location: location,
        "Applied City": app.applied_city || "—",
        Category: profile?.category || "—",
        Service: profile?.service || "—",
        Rank: profile?.rank || "—",
        "Applied On": appliedAt,
      };
    });

    const XLSX = await import("xlsx");
    const worksheet = XLSX.utils.json_to_sheet(dataToExport);

    // Auto-size columns
    const range = XLSX.utils.decode_range(worksheet["!ref"]);
    worksheet["!cols"] = [];
    for (let C = range.s.c; C <= range.e.c; ++C) {
      let maxWidth = 10;
      for (let R = range.s.r; R <= range.e.r; ++R) {
        const cell = worksheet[XLSX.utils.encode_cell({ c: C, r: R })];
        if (cell && cell.v) maxWidth = Math.max(maxWidth, String(cell.v).length);
      }
      worksheet["!cols"][C] = { wch: Math.min(maxWidth + 2, 60) };
    }

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Applicants");

    const safeTitle = (applicantsReq?.title || "applicants").replace(/[^a-z0-9]+/gi, "_").toLowerCase();
    XLSX.writeFile(workbook, `${safeTitle}_applicants.xlsx`);
  };

  // Full-detail export for allocated members — mirrors every field shown
  // across MemberDetailModal's tabs (Personal/Education/Service/Experience/
  // Job Preferences/Documents), not just name/phone, since this is meant to
  // replace opening each allocated member's profile one by one.
  const buildAllocatedMemberRow = (alloc, idx) => {
    const job = requirementsData.find((j) => j.id === alloc.jobId);
    const member = members.find((m) => m.id === alloc.userId) || {};
    const allocatedOn = alloc.allocatedAt?.toDate
      ? formatDateDDMMMYYYY(alloc.allocatedAt)
      : "—";
    return {
      "Sr No": idx + 1,
      Name: member.name || alloc.name || "Unknown",
      Email: member.email || "—",
      Mobile: member.phone || alloc.phone || "—",
      Gender: member.gender || "—",
      "Date of Birth": formatDateText(member.dateofbirth, "—"),
      Category: getMemberCategory(member) || member.category || "—",
      Service: member.service || "—",
      Rank: member.rank || "—",
      Level: member.level || "—",
      Trade: member.trade || "—",
      City: member.city || "—",
      State: member.state || "—",
      "Permanent Address": member.permanent_address || "—",
      "PIN Code": member.pincode || "—",
      "Father's Name": member.father_name || "—",
      "Mother's Name": member.mother_name || "—",
      Education: member.graduation_course || member.education || "—",
      "English Proficiency": member.english_proficiency || member.english || "—",
      "IT Skills": member.it_skills || "—",
      Skills: member.Skills || "—",
      "Govt Experience": member.govt_experience || "—",
      "Corporate Experience": member.corporate_experience || "—",
      "Total Experience": member.total_experience || "—",
      "Current CTC": member.current_ctc || "—",
      "Expected CTC": member.expected_ctc || "—",
      "Notice Period": member.notice_period || "—",
      "Preferred Job Location": member.preferred_job_location || "—",
      "Member ID": member.member_id || "—",
      "Resume URL": member.resume_fileurl || "—",
      Requirement: job?.title || "—",
      Company: job?.company || "—",
      Type: getTypeLabel(job?.type),
      "Allocated City": alloc.city || "—",
      "Allocated On": allocatedOn,
    };
  };

  const exportAllocatedMembersToXLSX = async (allocList, fileNameBase) => {
    if (!allocList || allocList.length === 0) {
      showToast("No allocated members to export.", "error");
      return;
    }

    const dataToExport = allocList.map((alloc, idx) => buildAllocatedMemberRow(alloc, idx));
    const XLSX = await import("xlsx");
    const worksheet = XLSX.utils.json_to_sheet(dataToExport);

    const range = XLSX.utils.decode_range(worksheet["!ref"]);
    worksheet["!cols"] = [];
    for (let C = range.s.c; C <= range.e.c; ++C) {
      let maxWidth = 10;
      for (let R = range.s.r; R <= range.e.r; ++R) {
        const cell = worksheet[XLSX.utils.encode_cell({ c: C, r: R })];
        if (cell && cell.v) maxWidth = Math.max(maxWidth, String(cell.v).length);
      }
      worksheet["!cols"][C] = { wch: Math.min(maxWidth + 2, 60) };
    }

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Allocated Members");

    const safeName = (fileNameBase || "allocated_members").replace(/[^a-z0-9]+/gi, "_").toLowerCase();
    XLSX.writeFile(workbook, `${safeName}_allocated_members.xlsx`);
  };


  if (error) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#f4f6f9",
          padding: "20px",
        }}
      >
        <div
          style={{
            background: "white",
            padding: "40px 60px",
            borderRadius: "16px",
            boxShadow: "0 10px 30px rgba(0,0,0,0.1)",
            textAlign: "center",
            maxWidth: "500px",
          }}
        >
          <div style={{ color: "#ef4444", fontSize: "3.5rem", marginBottom: "16px" }}>⚠️</div>
          <h2 style={{ color: "#1f2937", marginBottom: "16px" }}>Something went wrong</h2>
          <p style={{ color: "#4b5563", marginBottom: "24px" }}>{error}</p>
          <button
            onClick={() => window.location.reload()}
            style={{
              padding: "12px 32px",
              backgroundColor: "#c2d45e",
              color: "#243014",
              border: "none",
              borderRadius: "12px",
              fontWeight: "600",
              cursor: "pointer",
              fontSize: "1rem",
            }}
          >
            Refresh Page
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-container page-fill" style={{ backgroundColor: "#fff", padding: 0, color: "#212529" }}>
      {/* TOAST */}
      {toast.show && (
        <div
          style={{
            position: "fixed",
            top: "20px",
            right: "20px",
            background: toast.type === "success" ? "#10b981" : "#ef4444",
            color: "white",
            padding: "16px 28px",
            borderRadius: "12px",
            boxShadow: "0 10px 30px rgba(0,0,0,0.3)",
            zIndex: 10000,
            fontWeight: "600",
            fontSize: "16px",
            animation: "slideIn 0.4s ease-out",
          }}
        >
          {toast.message}
        </div>
      )}
      <style jsx>{`
        .req-page { display: flex; flex-direction: column; width: 100%; }
        .req-header { background: #fff; padding: 12px 32px 10px; border-bottom: 1px solid #e3e7ed; display: flex; flex-direction: column; gap: 10px; box-sizing: border-box; }
        .req-title-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
        .req-title { display: flex; flex-wrap: wrap; align-items: baseline; gap: 14px; }
        .req-title h1 { margin: 0; font-size: 22px; font-weight: 600; color: #1d2127; }
        .req-title { align-items: center !important; }
        .req-stats { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; }
        .req-stat { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px; border-radius: 999px; border: 1px solid; font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap; }
        .req-stat::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
        .req-stat b { font-size: 13px; font-weight: 700; }
        .req-stat:hover { filter: brightness(0.96); }
        .req-stat-total { background: #eef2e6; border-color: #cfd9c0; color: #2f4a22; }
        .req-stat-active { background: #e3f1e3; border-color: #b7dbb9; color: #1f5c26; }
        .req-stat-completed { background: #fde8e8; border-color: #f5c2c2; color: #9b1c1c; }
        .req-stat-allocated { background: #f1f6d6; border-color: #b6d7f5; color: #4a5a12; }
        .req-outline-btn { display: inline-flex; align-items: center; gap: 7px; height: 34px; padding: 0 11px; background: #fff; border: 1px solid #dde1e7; border-radius: 6px; color: #334155; font-size: 13px; cursor: pointer; white-space: nowrap; }
        .req-outline-btn:hover { background: #f6f8fa; }
        .req-controls-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
        .req-controls-row .member-toolbar-group { border: 1px solid #dde1e7; border-radius: 6px; background: #fff; display: flex; align-items: stretch; margin-left: auto; }
        .req-controls-row .member-toolbar-group > div:first-child { gap: 0 !important; }
        .req-controls-row .member-toolbar-group button { border: none !important; border-left: 1px solid #dde1e7 !important; border-radius: 0 !important; height: 32px !important; }
        .req-controls-row .member-toolbar-group > div:first-child > div:first-child button { border-left: none !important; border-radius: 6px 0 0 6px !important; }
        .req-controls-row .member-toolbar-group > div:last-child button { border-radius: 0 6px 6px 0 !important; }
        .req-meta-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
        .req-meta-left, .req-meta-right { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
        .req-primary-btn { display: inline-flex; align-items: center; gap: 7px; height: 30px; padding: 0 11px; background: #fff; color: #334155; border: 1px solid #dde1e7; border-radius: 6px; font-size: 13px; font-weight: 400; cursor: pointer; white-space: nowrap; }
        .req-primary-btn:hover { background: #f8fafc; }
        .req-select { height: 30px; padding: 0 6px; border: 1px solid #dde1e7; border-radius: 6px; font: inherit; font-size: 12px; background: #fff; color: #334155; cursor: pointer; }
        .req-range { font-size: 13px; color: #111827; font-weight: 600; white-space: nowrap; }
        .req-joined { display: flex; }
        .req-icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border: 1px solid #dde1e7; background: #fff; color: #475569; cursor: pointer; padding: 0; }
        .req-icon-btn:disabled { color: #b8bec7; cursor: default; }
        .req-icon-btn:not(:disabled):hover { background: #f2f3f5; }
        .req-body { background: #fff; flex: 1; border-top: 1px solid #dde1e7; }
        .req-table { width: 100%; min-width: 1000px; border-collapse: collapse; font-size: 13px; table-layout: fixed; }
        /* Fixed widths for the short columns; Title / Company / Location share the rest. */
        .req-table th:nth-child(1) { width: 36px; }
        .req-table th:nth-child(2) { width: 120px; }
        .req-table th:nth-child(6) { width: 160px; }
        .req-table th:nth-child(7) { width: 80px; }
        .req-table th:nth-child(8) { width: 90px; }
        .req-table th:nth-child(9) { width: 84px; }
        .req-table th:nth-child(10) { width: 116px; }
        .req-td { overflow: hidden; text-overflow: ellipsis; }
        .req-th { height: 42px; padding: 0 10px; text-align: left; font-weight: 600; font-size: 13px; color: #243014; white-space: nowrap; background: #c2d45e; border-bottom: 1px solid #aabd3f; position: sticky; top: 0; z-index: 1; }
        .req-sortable { cursor: pointer; user-select: none; }
        .req-td { height: 46px; padding: 0 10px; border-bottom: 1px solid #edf0f3; font-size: 13px; color: #3c4047; white-space: nowrap; vertical-align: middle; }
        .req-num { text-align: left; font-variant-numeric: tabular-nums; }
        .req-row { background: #fff; }
        .req-row:nth-child(odd) { background: #f7f8fb; }
        .req-row.is-selected { background: #f1f6d6; }
        .req-cb { width: 13px; height: 13px; margin: 0; accent-color: #c2d45e; cursor: pointer; vertical-align: middle; }
        .req-th .req-cb { width: 14px; height: 14px; accent-color: #fff; }
        .req-th svg { color: #243014; vertical-align: -1px; margin-left: 2px; }
        .req-trunc { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
        .req-type, .req-open, .req-closed, .req-count-pill { display: inline-flex; align-items: center; justify-content: center; height: 22px; padding: 0 10px; border-radius: 11px; font-size: 12px; font-weight: 600; }
        .req-type { background: #eef1f5; color: #3c4047; }
        .req-open, .req-count-pill { background: #e3f1e3; color: #1f5c26; }
        .req-closed { background: #fbe9e9; color: #9b1c1c; }
        .req-count-pill { border: 0; min-width: 28px; cursor: pointer; background: none !important; color: #3c4047 !important; font-size: 13px; font-weight: 400; padding: 0 4px; justify-content: flex-start; }
        .req-count-pill:hover { color: #5f6f14 !important; text-decoration: underline; }
        .req-act { display: inline-flex; align-items: center; height: 28px; padding: 0 10px; border: 1px solid #d0d5dd; background: #fff; border-radius: 4px; font: inherit; font-size: 13px; color: #3c4047; cursor: pointer; }
        .req-act:hover { background: #f2f3f5; }
        @keyframes slideIn {
          from { transform: translateX(100%); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }
      `}</style>

      {/* HEADER */}
      <div className="req-page page-fill-mid">
        <div className="req-header page-header-band">
          {/* Row 1: title + stats, Reset Filters */}
          <div className="req-title-row">
            <div className="req-title">
              <h1>
                {activeFilter === "All" ? "Requirements Allocations" : `${activeFilter} Requirements`}
              </h1>
              <span className="req-stats">
                {[
                  { type: "total", label: "Total", value: stats.total },
                  { type: "active", label: "Open", value: stats.active },
                  { type: "completed", label: "Closed", value: stats.completed },
                  { type: "allocated", label: "Allocated members", value: stats.totalAllocated },
                ].map((s) => (
                  <button key={s.type} type="button" className={`req-stat req-stat-${s.type}`} onClick={() => handleStatClick(s.type)} title="View details">
                    <b>{s.value.toLocaleString()}</b> {s.label}
                  </button>
                ))}
              </span>
            </div>
            <button
              type="button"
              className="req-outline-btn"
              onClick={() => {
                setActiveFilter("All");
                setRequirementsSearchTerm("");
                setTitleFilter([]);
                setGroupBy(null);
                setRequirementsCurrentPage(1);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
              Reset Filters
            </button>
          </div>

          {/* Row 2: search, Filters / Group By / Favorites */}
          <div className="req-controls-row">
            <OdooSearchBar
              variant="boxed"
              value={requirementsSearchTerm}
              onChange={(e) => setRequirementsSearchTerm(e.target.value)}
              placeholder="Search by title, company, location..."
              chips={[
                ...(activeFilter !== "All" ? [{ key: "filter", label: `Filter: ${activeFilter}`, onRemove: () => setActiveFilter("All") }] : []),
                ...(openOnly ? [{ key: "openOnly", label: "Status: Open", onRemove: () => setOpenOnly(false) }] : []),
                ...titleFilter.map((t) => ({ key: `title-${t}`, label: `Title: ${t}`, onRemove: () => { setTitleFilter((prev) => prev.filter((x) => x !== t)); setRequirementsCurrentPage(1); } })),
                ...(groupBy ? [{ key: "groupBy", label: `Group: ${groupByLabel(REQUIREMENTS_GROUP_BY_OPTIONS, groupBy)}`, onRemove: () => setGroupBy(null) }] : []),
              ]}
            />
            <div className="member-toolbar-group">
              <OdooViewToolbar
                variant="boxed"
                quickFilters={REQUIREMENTS_FILTERS.filter((f) => f !== "All").map((f) => ({
                  key: f,
                  label: f,
                  active: activeFilter === f,
                  onToggle: () => setActiveFilter(activeFilter === f ? "All" : f),
                }))}
                advancedContent={
                  <FilterAccordionList
                    sections={[{
                      key: "title",
                      label: "Title",
                      options: titleOptions,
                      selected: titleFilter,
                      onChange: (next) => { setTitleFilter(next); setRequirementsCurrentPage(1); },
                    }]}
                  />
                }
                groupByOptions={REQUIREMENTS_GROUP_BY_OPTIONS}
                groupBy={groupBy}
                onGroupByChange={setGroupBy}
                showViewToggle={false}
              />
              <FavoritesMenu
                favorites={reqFavorites}
                onApply={(fav) => {
                  setActiveFilter(REQUIREMENTS_FILTERS.includes(fav.activeFilter) ? fav.activeFilter : "All");
                  setGroupBy(fav.groupBy || null);
                  setTitleFilter(fav.titleFilter || []);
                  setRequirementsSearchTerm(fav.search || "");
                  setRequirementsCurrentPage(1);
                }}
                onDelete={(id) => setReqFavorites((prev) => prev.filter((f) => f.id !== id))}
                onSave={(name) =>
                  setReqFavorites((prev) => [
                    ...prev,
                    { id: `${Date.now()}`, name, activeFilter, groupBy, titleFilter, search: requirementsSearchTerm },
                  ])
                }
              />
            </div>
          </div>

          {locationFocusActive && (
            <div style={{ fontSize: "12.5px", color: "#4a5a12", background: "#f1f6d6", border: "1px solid #d9e49a", borderRadius: "8px", padding: "6px 12px", margin: "6px 0 2px", display: "inline-block" }}>
              📍 Applicants and allocations are counted only for locations matching “{requirementsSearchTerm.trim()}”.
            </div>
          )}

          {/* Row 3: actions left, pager + view toggle right */}
          <div className="req-meta-row">
            <SelectionActionMenu count={selectedReqIds.length} onExport={exportSelectedToCSV} onClear={() => setSelectedReqIds([])} />
            <div className="req-meta-left">
            </div>
            <div className="req-meta-right">
              <select
                aria-label="Records per page"
                className="req-select"
                value={requirementsPageSize}
                onChange={(e) => {
                  setRequirementsPageSize(Number(e.target.value));
                  setRequirementsCurrentPage(1);
                }}
              >
                {[10, 25, 50, 100, "All"].map((size) => (
                  <option key={size} value={size === "All" ? filteredRequirements.length : size}>
                    {size}
                  </option>
                ))}
              </select>
              <span className="req-range">
                {filteredRequirements.length === 0
                  ? "0 / 0"
                  : `${(requirementsCurrentPage - 1) * requirementsPageSize + 1}–${Math.min(requirementsCurrentPage * requirementsPageSize, filteredRequirements.length)} / ${filteredRequirements.length}`}
              </span>
              <div className="req-joined">
                <button
                  type="button"
                  className="req-icon-btn"
                  aria-label="Previous page"
                  disabled={requirementsCurrentPage <= 1}
                  onClick={() => setRequirementsCurrentPage((p) => p - 1)}
                  style={{ borderRadius: "6px 0 0 6px" }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
                </button>
                <button
                  type="button"
                  className="req-icon-btn"
                  aria-label="Next page"
                  disabled={requirementsCurrentPage >= requirementsTotalPages}
                  onClick={() => setRequirementsCurrentPage((p) => p + 1)}
                  style={{ borderRadius: "0 6px 6px 0", marginLeft: "-1px" }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
                </button>
              </div>
              <div className="req-joined">
                <button
                  type="button"
                  className="req-icon-btn"
                  aria-label="List view"
                  aria-pressed={kanbanView === "list"}
                  onClick={() => setKanbanView("list")}
                  style={{ borderRadius: "6px 0 0 6px", ...(kanbanView === "list" ? { background: "#f1f6d6", color: "#5f6f14" } : {}) }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
                </button>
                <button
                  type="button"
                  className="req-icon-btn"
                  aria-label="Kanban view"
                  aria-pressed={kanbanView === "kanban"}
                  onClick={() => setKanbanView("kanban")}
                  style={{ borderRadius: "0 6px 6px 0", marginLeft: "-1px", ...(kanbanView === "kanban" ? { background: "#f1f6d6", color: "#5f6f14" } : {}) }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="4" width="4" height="16" /><rect x="10" y="4" width="4" height="10" /><rect x="16" y="4" width="4" height="13" /></svg>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* REQUIREMENTS SECTION */}
        <div className="req-body page-fill-mid">
        {loading ? (
          <TableLoadingSpinner label="Loading requirements…" />
        ) : displayedRequirements.length === 0 ? (
          <div style={{ textAlign: "center", padding: "60px 20px", color: "#666" }}>
            <p style={{ fontSize: "16px" }}>No Requirements found.</p>
          </div>
        ) : kanbanView === "kanban" ? (
          <div className="page-fill-scroll" style={{ padding: "16px 32px" }}>
            {groupedRequirements
              ? nestGroups(groupedRequirements, collapsedGroups.has).map(({ key: label, label: groupTitle, level: groupLevel, count: groupCount, open: groupOpen, items: items }) => (
                  <div key={label} style={{ marginBottom: "20px" }}>
                    <div onClick={() => toggleGroupCollapsed(label)} style={{ fontWeight: 700, fontSize: "14px", color: "#334155", marginBottom: "10px", cursor: "pointer", userSelect: "none" }}>
                      {groupLevel > 0 && <span style={{ display: "inline-block", width: groupLevel * 20, flexShrink: 0 }} />}<span style={{ display: "inline-block", marginRight: "8px", transform: !groupOpen ? "rotate(-90deg)" : "none" }}>▾</span>{groupTitle} <span style={{ fontWeight: 500, color: "#94a3b8" }}>({groupCount})</span>
                    </div>
                    <div style={{ display: !items ? "none" : "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: "16px" }}>
                      {(items || []).map((req) => (
                        <RequirementCard
                          key={req.id}
                          req={req}
                          allocatedCount={allocatedCountFor(req)}
                          applicantCount={applicantCountFor(req)}
                          onViewDetails={() => { setSelectedReq(req); setShowJobModal(true); }}
                          onViewApplicants={() => fetchApplicants(req)}
                        />
                      ))}
                    </div>
                  </div>
                ))
              : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: "16px" }}>
                  {displayedRequirements.map((req) => (
                    <RequirementCard
                      key={req.id}
                      req={req}
                      allocatedCount={allocatedCountFor(req)}
                      applicantCount={applicantCountFor(req)}
                      onViewDetails={() => { setSelectedReq(req); setShowJobModal(true); }}
                      onViewApplicants={() => fetchApplicants(req)}
                    />
                  ))}
                </div>
              )}
          </div>
        ) : (
          <div className="page-fill-scroll" style={{ minWidth: "100%" }}>
            <table className="req-table">
              <thead>
                <tr>
                  <th className="req-th" style={{ width: "36px" }}>
                    <input
                      className="req-cb"
                      type="checkbox"
                      aria-label="Select all requirements"
                      checked={displayedRequirements.length > 0 && displayedRequirements.every((r) => selectedReqIds.includes(r.id))}
                      onChange={(e) =>
                        setSelectedReqIds(e.target.checked ? displayedRequirements.map((r) => r.id) : [])
                      }
                    />
                  </th>
                  {[
                    ["type", "Type", false],
                    ["title", "Title", false],
                    ["company", "Company", false],
                    ["location", "Location", false],
                    ["salary", "Compensation", true],
                    ["allocated", "Allocated", true],
                    ["applicants", "Applicants", true],
                    ["status", "Status", false],
                  ].map(([key, label, numeric]) => (
                    <th
                      key={key}
                      className={numeric ? "req-th req-sortable req-num" : "req-th req-sortable"}
                      {...sortHeaderProps(key, reqSort, handleReqSort)}
                    >
                      {label}
                      <SortArrow active={reqSort.key === key} dir={reqSort.dir} />
                    </th>
                  ))}
                  <th className="req-th">Actions</th>
                </tr>
              </thead>
              <tbody>
                {groupedRequirements
                  ? nestGroups(groupedRequirements, collapsedGroups.has).map(({ key: label, label: groupTitle, level: groupLevel, count: groupCount, open: groupOpen, items: items }) => (
                      <Fragment key={label}>
                        <tr>
                          <td colSpan={10} onClick={() => toggleGroupCollapsed(label)} style={{ height: "40px", padding: "0 12px", fontWeight: 600, fontSize: "13px", color: "#334155", background: "#f1f5f9", borderBottom: "1px solid #dde1e7", cursor: "pointer", userSelect: "none" }}>
                            {groupLevel > 0 && <span style={{ display: "inline-block", width: groupLevel * 20, flexShrink: 0 }} />}<span style={{ display: "inline-block", marginRight: "8px", transform: !groupOpen ? "rotate(-90deg)" : "none" }}>▾</span>{groupTitle} <span style={{ fontWeight: 500, color: "#64748b" }}>({groupCount})</span>
                          </td>
                        </tr>
                        {!!items && (items || []).map(renderRequirementRow)}
                      </Fragment>
                    ))
                  : displayedRequirements.map(renderRequirementRow)}
              </tbody>
            </table>
          </div>
        )}
        </div>
      </div>

      {/* ------------------ MODALS ------------------ */}

      {/* JOB/PROJECT DETAILS MODAL */}
      {showJobModal && selectedReq && (
        <div
          className="modal-overlay"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
          }}
          onClick={() => setShowJobModal(false)}
        >
          <div
            style={{
              background: "white",
              borderRadius: "20px",
              padding: "40px",
              width: "90vw",
              maxWidth: "900px",
              maxHeight: "85vh",
              overflowY: "auto",
              boxShadow: "0 10px 40px rgba(0,0,0,0.2)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {selectedReq.logo && (
              <img
                src={selectedReq.logo}
                alt="Logo"
                style={{ width: 120, borderRadius: 16, marginBottom: 24, objectFit: "contain", boxShadow: "0 4px 10px rgba(0,0,0,0.1)" }}
              />
            )}
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "16px", marginBottom: "16px" }}>
              <h2 style={{ fontSize: "28px", marginBottom: 0, color: "#1f2937" }}>
                {getTypeLabel(selectedReq.type)}: {selectedReq.title}
              </h2>
              {/* Hidden while the Allocated Members / member popups sit on top. */}
              <RecordPager
                index={showAllocatedMembersModal || showMemberDetailModal ? -1 : jobNavIndex}
                total={jobNavRequirements.length}
                onPrev={() => goToJobDetails(jobNavIndex - 1)}
                onNext={() => goToJobDetails(jobNavIndex + 1)}
              />
            </div>
            <p style={{ fontSize: "16px", color: "#4b5563", marginBottom: "8px" }}>
              <strong>Company:</strong> {selectedReq.company}
            </p>
            <LocationField location={selectedReq.location} locationList={selectedReq.locationList} />
            <p style={{ fontSize: "16px", color: "#4b5563", marginBottom: "8px" }}>
              <strong>Compensation:</strong> {selectedReq.salary}
            </p>
            <p style={{ fontSize: "16px", color: "#4b5563", marginBottom: "8px" }}>
              <strong>Posted On:</strong> {formatDateText(selectedReq.postedOn, "—")}
            </p>
            {selectedReq.benefits && (
              <p style={{ fontSize: "16px", color: "#4b5563", marginBottom: "8px" }}>
                <strong>Benefits:</strong> {selectedReq.benefits}
              </p>
            )}
            <p style={{ fontSize: "16px", color: "#4b5563", marginBottom: "24px" }}>
              <strong>Status:</strong>{" "}
              <span
                style={{
                  backgroundColor: selectedReq.status === "active" ? "#dcfce7" : "#fee2e2",
                  color: selectedReq.status === "active" ? "#166534" : "#991b1b",
                  padding: "6px 12px",
                  borderRadius: "20px",
                  fontWeight: "600",
                }}
              >
                {selectedReq.status === "active" ? "Open" : "Closed"}
              </span>
            </p>
            <div style={{ backgroundColor: "#f9fafb", padding: "20px", borderRadius: "12px", marginBottom: "32px" }}>
              <strong style={{ fontSize: "18px", display: "block", marginBottom: "12px" }}>
                {getTypeLabel(selectedReq.type)} Description:
              </strong>
              <div
                style={{ lineHeight: "1.7", color: "#374151" }}
                dangerouslySetInnerHTML={{
                  __html: (selectedReq.jd ?? "")
                    .replace(/\n/g, "<br>")
                    .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>"),
                }}
              />
            </div>
            <div style={{ display: "flex", gap: "16px", justifyContent: "flex-end" }}>
              {selectedReq.status === "active" && (
                <button
                  onClick={() => {
                    setShowJobModal(false);
                    setMemberSearchTerm("");
                    setGenderFilter("");
                    setStateFilter("");
                    setCityFilter("");
                    setCategoryFilter("");
                    setServiceFilter("");
                    setRankFilter("");
                    setLevelFilter("");
                    setSelectedMemberIds([]);
                    setAllocationCity("");
                    setCurrentPage(1);
                    // Multi-city requirements ask which city first, in their
                    // own step — only after that opens the member list.
                    if (selectedReq.locationList && selectedReq.locationList.length > 1) {
                      setPickedCity("");
                      setShowCityPickerModal(true);
                    } else {
                      setShowAllocateModal(true);
                    }
                  }}
                  style={{
                    padding: "12px 24px",
                    backgroundColor: "#c2d45e",
                    color: "#243014",
                    borderRadius: "30px",
                    border: "none",
                    fontWeight: "600",
                    cursor: "pointer",
                  }}
                >
                  Allocate Members
                </button>
              )}
              <button
                onClick={() => { setAllocatedCityFilter(matchedCitiesFor(selectedReq) ? SEARCH_CITIES : ""); setShowAllocatedMembersModal(true); }}
                style={{
                  padding: "12px 24px",
                  backgroundColor: "#c2d45e",
                  color: "#243014",
                  borderRadius: "30px",
                  border: "none",
                  fontWeight: "600",
                  cursor: "pointer",
                }}
              >
                Allocated Members ({matchedCitiesFor(selectedReq) ? allocatedCountFor(selectedReq) : allocatedMembers.length})
              </button>
              <button
                onClick={() => setShowJobModal(false)}
                style={{
                  padding: "12px 24px",
                  backgroundColor: "#e5e7eb",
                  color: "#1f2937",
                  borderRadius: "30px",
                  border: "none",
                  fontWeight: "600",
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CITY PICKER MODAL — first step for requirements spanning multiple
          cities; only once a city is chosen here does the member list open. */}
      {showCityPickerModal && selectedReq && (
        <div
          className="modal-overlay"
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1050, padding: "20px" }}
          onClick={() => {
            setShowCityPickerModal(false);
            setShowJobModal(true);
          }}
        >
          <div
            style={{ background: "white", borderRadius: "20px", padding: "36px", width: "90vw", maxWidth: "460px", boxShadow: "0 20px 60px rgba(0,0,0,0.25)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 style={{ fontSize: "22px", marginBottom: "8px", color: "#1f2937" }}>Which city are you allocating for?</h2>
            <p style={{ fontSize: "14px", color: "#6b7280", marginBottom: "20px" }}>
              <strong>{selectedReq.title}</strong> covers {selectedReq.locationList?.length} cities — pick one to continue.
            </p>
            <select
              value={pickedCity}
              onChange={(e) => setPickedCity(e.target.value)}
              style={{ width: "100%", padding: "12px 14px", borderRadius: "10px", border: "2px solid #e2e8f0", fontSize: "14px", boxSizing: "border-box", marginBottom: "24px" }}
            >
              <option value="">Select a city...</option>
              {selectedReq.locationList?.map((city) => (
                <option key={city} value={city}>
                  {city}
                </option>
              ))}
            </select>
            <div style={{ display: "flex", gap: "12px", justifyContent: "flex-end" }}>
              <button
                onClick={() => {
                  setShowCityPickerModal(false);
                  setShowJobModal(true);
                }}
                style={{ padding: "12px 24px", backgroundColor: "#e5e7eb", color: "#1f2937", borderRadius: "30px", border: "none", fontWeight: "600", cursor: "pointer" }}
              >
                Cancel
              </button>
              <button
                disabled={!pickedCity}
                onClick={() => {
                  setAllocationCity(pickedCity);
                  setShowCityPickerModal(false);
                  setShowAllocateModal(true);
                }}
                style={{
                  padding: "12px 24px",
                  backgroundColor: pickedCity ? "#c2d45e" : "#d1d5db",
                  color: "#243014",
                  borderRadius: "30px",
                  border: "none",
                  fontWeight: "600",
                  cursor: pickedCity ? "pointer" : "not-allowed",
                }}
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ALLOCATE MEMBERS MODAL */}
      {showAllocateModal && selectedReq && (
        <div
          className="modal-overlay"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1100,
            padding: "20px",
          }}
          onClick={() => setShowAllocateModal(false)}
        >
          <div
            style={{
              background: "white",
              borderRadius: "20px",
              padding: "32px",
              width: "90vw",
              maxWidth: "1450px",
              minWidth: "1150px",
              maxHeight: "90vh",
              overflowY: "auto",
              boxShadow: "0 20px 60px rgba(0,0,0,0.25)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 style={{ fontSize: "28px", marginBottom: "16px", color: "#1f2937" }}>
              Allocate Members to: <strong>{selectedReq.title}</strong>
            </h2>
            <p style={{ fontSize: "16px", color: "#4b5563", marginBottom: "24px" }}>
              <strong>Company:</strong> {selectedReq.company} | <strong>Location:</strong>{" "}
              <span title={selectedReq.location}>{formatLocationSummary(selectedReq.location, selectedReq.locationList)}</span>
            </p>

            {allocationCity && (
              <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "24px" }}>
                <span
                  style={{ padding: "8px 16px", borderRadius: "20px", backgroundColor: "#f1f6d6", color: "#5f6f14", fontWeight: "700", fontSize: "14px" }}
                >
                  Allocating for: {allocationCity}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowAllocateModal(false);
                    setPickedCity(allocationCity);
                    setShowCityPickerModal(true);
                  }}
                  style={{ background: "none", border: "none", color: "#5f6f14", fontWeight: "600", fontSize: "13px", cursor: "pointer", textDecoration: "underline" }}
                >
                  Change city
                </button>
              </div>
            )}

            {selectedReq.status !== "active" && (
              <div
                style={{
                  background: "#fef2f2",
                  color: "#991b1b",
                  padding: "16px 20px",
                  borderRadius: "12px",
                  marginBottom: "24px",
                  border: "1px solid #fecaca",
                  fontWeight: "500",
                }}
              >
                <strong>Warning:</strong> This {selectedReq.type} is <strong>closed</strong>. You cannot allocate new members.
              </div>
            )}

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(620px, 3fr) 360px",
                gap: "32px",
                width: "100%",
                minWidth: "980px",
                boxSizing: "border-box",
                marginBottom: "40px",
              }}
            >
              {/* Left - Members List */}
              <div>
                <div
                  style={{
                    maxHeight: "520px",
                    overflowY: "auto",
                    border: "2px solid #e2e8f0",
                    borderRadius: "16px",
                    backgroundColor: "white",
                    padding: "12px",
                  }}
                >
                  {paginatedMembers.length === 0 ? (
                    <p style={{ textAlign: "center", padding: "80px 20px", color: "#888", fontSize: "16px" }}>
                      {members.length === 0 ? "Loading members..." : "No members found matching filters."}
                    </p>
                  ) : (
                    paginatedMembers.map((member, memberIndex) => (
                      <label
                        key={member.id}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          padding: "18px",
                          borderBottom: "1px solid #eee",
                          cursor: "pointer",
                          borderRadius: "12px",
                          margin: "6px 0",
                          backgroundColor: selectedMemberIds.includes(member.id) ? "#f1f6d6" : "transparent",
                          transition: "background-color 0.3s",
                        }}
                        onMouseEnter={(e) => {
                          if (!selectedMemberIds.includes(member.id)) e.currentTarget.style.backgroundColor = "#f9fafb";
                        }}
                        onMouseLeave={(e) => {
                          if (!selectedMemberIds.includes(member.id)) e.currentTarget.style.backgroundColor = "transparent";
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", flex: 1, gap: "16px" }}>
                          <input
                            type="checkbox"
                            checked={selectedMemberIds.includes(member.id)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedMemberIds((prev) => [...prev, member.id]);
                              } else {
                                setSelectedMemberIds((prev) => prev.filter((id) => id !== member.id));
                              }
                            }}
                            disabled={selectedReq.status !== "active"}
                            style={{ transform: "scale(1.5)", accentColor: "#c2d45e" }}
                          />
                          <div>
                            <strong style={{ fontSize: "18px", color: "#1f2937" }}>{member.name}</strong>
                            <br />
                            <small style={{ color: "#6b7280", fontSize: "14px" }}>
                              {member.email} | {member.phone} | {member.designation}
                            </small>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openMemberDetail(paginatedMembers, memberIndex);
                          }}
                          style={{
                            background: "#c2d45e",
                            color: "#243014",
                            border: "none",
                            padding: "10px 20px",
                            borderRadius: "20px",
                            cursor: "pointer",
                            fontSize: "14px",
                            fontWeight: "600",
                          }}
                        >
                          <FaEye /> View
                        </button>
                      </label>
                    ))
                  )}
                </div>

                {/* Pagination for members */}
                {totalPages > 1 && (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "24px", flexWrap: "wrap", gap: "16px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                      <span style={{ fontSize: "14px", color: "#6b7280" }}>Rows per page:</span>
                      <select
                        value={pageSizeAllocate}
                        onChange={(e) => {
                          setPageSizeAllocate(Number(e.target.value));
                          setCurrentPage(1);
                        }}
                        style={{ padding: "10px 14px", borderRadius: "12px", border: "2px solid #e2e8f0" }}
                      >
                        {[100, 500, 1000, 5000, "All"].map((size) => (
                          <option key={size} value={size === "All" ? filteredMembers.length : size}>
                            {size}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div style={{ display: "flex", gap: "12px", alignItems: "center" }}>
                      <button
                        disabled={currentPage === 1}
                        onClick={() => setCurrentPage((p) => p - 1)}
                        style={{
                          padding: "10px 20px",
                          borderRadius: "12px",
                          background: currentPage === 1 ? "#e5e7eb" : "#c2d45e",
                          color: "#243014",
                          border: "none",
                          fontWeight: "600",
                        }}
                      >
                        Previous
                      </button>
                      <span style={{ padding: "10px", fontSize: "14px" }}>
                        Page {currentPage} of {totalPages}
                      </span>
                      <button
                        disabled={currentPage === totalPages}
                        onClick={() => setCurrentPage((p) => p + 1)}
                        style={{
                          padding: "10px 20px",
                          borderRadius: "12px",
                          background: currentPage === totalPages ? "#e5e7eb" : "#c2d45e",
                          color: "#243014",
                          border: "none",
                          fontWeight: "600",
                        }}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Right - Filters Sidebar */}
              <div
                style={{
                  background: "#f8fafc",
                  padding: "28px",
                  borderRadius: "16px",
                  border: "2px solid #e2e8f0",
                  width: "360px",
                  flexShrink: 0,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "24px" }}>
                  <h3 style={{ margin: 0, fontSize: "20px", fontWeight: "700" }}>Filters</h3>
                  <button
                    onClick={() => {
                      setMemberSearchTerm("");
                      setGenderFilter("");
                      setStateFilter("");
                      setCityFilter("");
                      setCategoryFilter("");
                      setServiceFilter("");
                      setRankFilter("");
                      setLevelFilter("");
                      setCurrentPage(1);
                    }}
                    style={{
                      background: "#ef4444",
                      color: "white",
                      border: "none",
                      padding: "8px 16px",
                      borderRadius: "20px",
                      fontWeight: "600",
                      cursor: "pointer",
                    }}
                  >
                    Clear All
                  </button>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                  <div style={{ position: "relative" }}>
                    <FaSearch style={{ position: "absolute", left: "16px", top: "50%", transform: "translateY(-50%)", color: "#9ca3af" }} />
                    <input
                      type="text"
                      placeholder="Search name, email, phone, role..."
                      value={memberSearchTerm}
                      onChange={(e) => setMemberSearchTerm(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "14px 16px 14px 48px",
                        borderRadius: "12px",
                        border: "2px solid #d1d5db",
                        fontSize: "15px",
                      }}
                    />
                  </div>

                  <select
                    value={genderFilter}
                    onChange={(e) => setGenderFilter(e.target.value)}
                    style={{ padding: "14px", borderRadius: "12px", border: "2px solid #d1d5db", fontSize: "15px" }}
                  >
                    <option value="">All Genders</option>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                  </select>

                  <input
                    list="states-list"
                    value={stateFilter}
                    onChange={(e) => setStateFilter(e.target.value)}
                    placeholder="State"
                    style={{ padding: "14px", borderRadius: "12px", border: "2px solid #d1d5db", fontSize: "15px" }}
                  />
                  <datalist id="states-list">
                    {uniqueStates.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>

                  <input
                    list="cities-list"
                    value={cityFilter}
                    onChange={(e) => setCityFilter(e.target.value)}
                    placeholder="City"
                    style={{ padding: "14px", borderRadius: "12px", border: "2px solid #d1d5db", fontSize: "15px" }}
                  />
                  <datalist id="cities-list">
                    {uniqueCities.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>

                  <input
                    list="categories-list"
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    placeholder="Category"
                    style={{ padding: "14px", borderRadius: "12px", border: "2px solid #d1d5db", fontSize: "15px" }}
                  />
                  <datalist id="categories-list">
                    {uniqueCategories.map((o) => (
                      <option key={o} value={o} />
                    ))}
                  </datalist>

                  <input
                    list="services-list"
                    value={serviceFilter}
                    onChange={(e) => setServiceFilter(e.target.value)}
                    placeholder="Service"
                    style={{ padding: "14px", borderRadius: "12px", border: "2px solid #d1d5db", fontSize: "15px" }}
                  />
                  <datalist id="services-list">
                    {uniqueServices.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>

                  <input
                    list="ranks-list"
                    value={rankFilter}
                    onChange={(e) => setRankFilter(e.target.value)}
                    placeholder="Rank"
                    style={{ padding: "14px", borderRadius: "12px", border: "2px solid #d1d5db", fontSize: "15px" }}
                  />
                  <datalist id="ranks-list">
                    {uniqueRanks.map((r) => (
                      <option key={r} value={r} />
                    ))}
                  </datalist>

                  <input
                    list="levels-list"
                    value={levelFilter}
                    onChange={(e) => setLevelFilter(e.target.value)}
                    placeholder="Level"
                    style={{ padding: "14px", borderRadius: "12px", border: "2px solid #d1d5db", fontSize: "15px" }}
                  />
                  <datalist id="levels-list">
                    {uniqueLevels.map((l) => (
                      <option key={l} value={l} />
                    ))}
                  </datalist>
                </div>
              </div>
            </div>

            <div style={{ display: "flex", gap: "16px", justifyContent: "flex-end" }}>
              <button
                disabled={
                  selectedReq.status !== "active" ||
                  selectedMemberIds.length === 0 ||
                  (selectedReq.locationList?.length > 1 && !allocationCity)
                }
                onClick={async () => {
                  if (selectedReq.status !== "active") {
                    showToast("Cannot allocate to a closed requirement", "error");
                    return;
                  }
                  if (selectedReq.locationList?.length > 1 && !allocationCity) {
                    showToast("Please select which city you're allocating to.", "error");
                    return;
                  }
                  try {
                    const alreadyAllocatedUserIds = new Set(allocatedMembers.map((a) => a.userId));
                    const newMembers = selectedMemberIds.filter((id) => !alreadyAllocatedUserIds.has(id));
                    const already = selectedMemberIds.filter((id) => alreadyAllocatedUserIds.has(id));

                    if (already.length > 0) {
                      const names = already.map((id) => members.find((m) => m.id === id)?.name || "Unknown").join(", ");
                      showToast(`${already.length} member(s) already allocated: ${names}`, "error");
                    }

                    if (newMembers.length === 0) {
                      setSelectedMemberIds([]);
                      return;
                    }

                    const promises = newMembers.map((userId) => {
                      const member = members.find((m) => m.id === userId);
                      return addDoc(collection(db, "allocations"), {
                        jobId: selectedReq.id,
                        userId,
                        name: member.name,
                        phone: member.phone || "—",
                        allocatedAt: serverTimestamp(),
                        ...(allocationCity ? { city: allocationCity } : {}),
                      });
                    });

                    await Promise.all(promises);
                    // No per-allocation email anymore — a single daily 4pm
                    // summary (api/send-allocation-summary.js) covers every
                    // allocation across Jobs/Projects/Temp Staffing instead.
                    showToast(`Successfully allocated ${newMembers.length} new member(s)!`, "success");
                    setSelectedMemberIds([]);
                    setAllocationCity("");
                    setShowAllocateModal(false);
                    setShowJobModal(true);
                  } catch (err) {
                    console.error("Allocation error:", err);
                    showToast("Failed to allocate members.", "error");
                  }
                }}
                style={{
                  padding: "12px 28px",
                  backgroundColor:
                    selectedReq.status !== "active" || selectedMemberIds.length === 0 || (selectedReq.locationList?.length > 1 && !allocationCity)
                      ? "#d1d5db"
                      : "#c2d45e",
                  color: "white",
                  borderRadius: "30px",
                  border: "none",
                  fontWeight: "600",
                  cursor:
                    selectedReq.status === "active" && selectedMemberIds.length > 0 && !(selectedReq.locationList?.length > 1 && !allocationCity)
                      ? "pointer"
                      : "not-allowed",
                }}
              >
                Save Allocation ({selectedMemberIds.length})
              </button>

              <button
                onClick={() => {
                  setShowAllocateModal(false);
                  setShowJobModal(true);
                  setSelectedMemberIds([]);
                  setAllocationCity("");
                }}
                style={{
                  padding: "12px 28px",
                  backgroundColor: "#e5e7eb",
                  color: "#1f2937",
                  borderRadius: "30px",
                  border: "none",
                  fontWeight: "600",
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ALLOCATED MEMBERS MODAL */}
      {showAllocatedMembersModal && selectedReq && (
        <div
          className="modal-overlay"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1100,
          }}
          onClick={() => setShowAllocatedMembersModal(false)}
        >
          <div
            style={{
              background: "white",
              borderRadius: "20px",
              padding: "40px",
              width: "90vw",
              maxWidth: "1000px",
              maxHeight: "85vh",
              overflowY: "auto",
              boxShadow: "0 10px 40px rgba(0,0,0,0.2)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", marginBottom: "16px" }}>
              <h2 style={{ fontSize: "28px", margin: 0, color: "#1f2937" }}>
                Allocated Members for: <strong>{selectedReq.title}</strong> ({allocatedMembers.length})
              </h2>
              {allocatedMembers.length > 0 && (
                <button
                  onClick={() => exportAllocatedMembersToXLSX(allocatedMembers, selectedReq.title)}
                  title="Export full details of all allocated members to Excel"
                  style={{
                    padding: "10px 20px",
                    backgroundColor: "#10b981",
                    color: "white",
                    borderRadius: "30px",
                    border: "none",
                    fontWeight: "700",
                    fontSize: "13px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    flexShrink: 0,
                    whiteSpace: "nowrap",
                  }}
                >
                  <FaFileExport /> Export Excel
                </button>
              )}
            </div>
            <p style={{ fontSize: "16px", color: "#4b5563", marginBottom: allocatedCityOptions.length > 1 ? "14px" : "24px" }}>
              <strong>Company:</strong> {selectedReq.company} | <strong>Location:</strong>{" "}
              <span title={selectedReq.location}>{formatLocationSummary(selectedReq.location, selectedReq.locationList)}</span>
            </p>
            {(allocatedCityOptions.length > 1 || allocatedSearchOption) && (
              <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", marginBottom: "16px" }}>
                <CityFilterSelect options={allocatedCityOptions} value={allocatedCityFilter} onChange={setAllocatedCityFilter} total={allocatedRows.length} searchOption={allocatedSearchOption} />
                {allocatedCityFilter && (
                  <span style={{ fontSize: "13px", color: "#64748b" }}>
                    Showing {visibleAllocatedRows.length} of {allocatedRows.length}
                  </span>
                )}
              </div>
            )}

            <div
              style={{
                maxHeight: "500px",
                overflowY: "auto",
                border: "2px solid #e2e8f0",
                borderRadius: "16px",
                padding: "10px",
                backgroundColor: "white",
              }}
            >
              {allocatedMembers.length === 0 ? (
                <p style={{ textAlign: "center", padding: "60px", color: "#888", fontSize: "16px" }}>No members allocated yet.</p>
              ) : (
                visibleAllocatedRows.map(({ alloc, member, city }, allocIndex) => {
                  return (
                    <div
                      key={alloc.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "20px",
                        borderBottom: "1px solid #eee",
                        borderRadius: "12px",
                        margin: "8px 0",
                        backgroundColor: "#f8fafc",
                        transition: "background-color 0.3s",
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = "#f3f4f6")}
                      onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = "#f8fafc")}
                    >
                      <div>
                        <strong style={{ fontSize: "18px", color: "#1f2937" }}>{member.name}</strong>
                        <br />
                        <small style={{ color: "#6b7280", fontSize: "14px" }}>
                          Email: {member.email} | Phone: {member.phone} | Role: {member.designation}
                          {city ? <> | City: <strong style={{ color: "#334155" }}>{city}</strong></> : null}
                        </small>
                      </div>
                      <div style={{ display: "flex", gap: "16px" }}>
                        <button
                          onClick={() => openMemberDetail(visibleAllocatedMembers, allocIndex)}
                          style={{
                            background: "#c2d45e",
                            color: "#243014",
                            border: "none",
                            padding: "12px 24px",
                            borderRadius: "20px",
                            fontSize: "14px",
                            fontWeight: "600",
                          }}
                        >
                          <FaEye /> View
                        </button>
                        <button
                          onClick={() => {
                            setAllocationToDelete({
                              allocationId: alloc.id,
                              memberName: member.name,
                              requirementTitle: selectedReq.title,
                            });
                            setShowDeleteConfirmModal(true);
                          }}
                          style={{
                            background: "#fee2e2",
                            color: "#dc2626",
                            border: "2px solid #fecaca",
                            padding: "12px 24px",
                            borderRadius: "20px",
                            fontSize: "14px",
                            fontWeight: "600",
                          }}
                        >
                          <FaTrashAlt /> Remove
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "40px" }}>
              <button
                onClick={() => setShowAllocatedMembersModal(false)}
                style={{
                  padding: "12px 24px",
                  backgroundColor: "#e5e7eb",
                  color: "#1f2937",
                  borderRadius: "30px",
                  border: "none",
                  fontWeight: "600",
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {showDeleteConfirmModal && allocationToDelete && (
        <div
          className="modal-overlay"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.7)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1200,
          }}
          onClick={() => setShowDeleteConfirmModal(false)}
        >
          <div
            style={{
              background: "white",
              borderRadius: "20px",
              padding: "40px",
              width: "90vw",
              maxWidth: "500px",
              textAlign: "center",
              boxShadow: "0 10px 40px rgba(0,0,0,0.3)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 style={{ color: "#dc2626", marginBottom: "20px", fontSize: "24px" }}>Remove Allocation?</h2>
            <p style={{ marginBottom: "32px", fontSize: "16px", color: "#374151" }}>
              Are you sure you want to remove <strong>{allocationToDelete.memberName}</strong>
              <br />
              from <strong>{allocationToDelete.requirementTitle}</strong>?
            </p>
            <div style={{ display: "flex", gap: "16px", justifyContent: "center" }}>
              <button
                onClick={() => {
                  setShowDeleteConfirmModal(false);
                  setAllocationToDelete(null);
                }}
                style={{
                  padding: "12px 24px",
                  backgroundColor: "#e5e7eb",
                  color: "#1f2937",
                  borderRadius: "30px",
                  border: "none",
                  fontWeight: "600",
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  try {
                    await deleteDoc(doc(db, "allocations", allocationToDelete.allocationId));
                    showToast(
                      `${allocationToDelete.memberName} removed from ${allocationToDelete.requirementTitle}`,
                      "success"
                    );
                  } catch (err) {
                    console.error("Delete allocation error:", err);
                    showToast("Failed to remove allocation", "error");
                  } finally {
                    setShowDeleteConfirmModal(false);
                    setAllocationToDelete(null);
                  }
                }}
                style={{
                  padding: "12px 24px",
                  backgroundColor: "#dc2626",
                  color: "white",
                  borderRadius: "30px",
                  border: "none",
                  fontWeight: "600",
                  cursor: "pointer",
                }}
              >
                Yes, Remove
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ALL ALLOCATIONS MODAL */}
      {showAllAllocationsModal && (
        <div
          className="modal-overlay"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1100,
          }}
          onClick={() => { setShowAllAllocationsModal(false); setAllocationDateRange(null); }}
        >
          <div
            style={{
              background: "white",
              borderRadius: "20px",
              padding: "32px",
              width: "90vw",
              maxWidth: "1400px",
              minWidth: "1100px",
              maxHeight: "90vh",
              overflowY: "auto",
              boxShadow: "0 20px 60px rgba(0,0,0,0.25)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", marginBottom: "24px" }}>
              <h2 style={{ fontSize: "28px", margin: 0, color: "#1f2937" }}>
                {allocationDateRange
                  ? `Allocated ${formatAllocationRange(allocationDateRange)} (${filteredAllAllocations.length})`
                  : `All Allocated Members (${stats.totalAllocated})`}
              </h2>
              {filteredAllAllocations.length > 0 && (
                <button
                  onClick={() =>
                    exportAllocatedMembersToXLSX(
                      filteredAllAllocations,
                      allocationTitleFilter || allocationCompanyFilter || allocationDateRange ? "filtered" : "all"
                    )
                  }
                  title="Export full details of all allocated members to Excel"
                  style={{
                    padding: "10px 20px",
                    backgroundColor: "#10b981",
                    color: "white",
                    borderRadius: "30px",
                    border: "none",
                    fontWeight: "700",
                    fontSize: "13px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    flexShrink: 0,
                    whiteSpace: "nowrap",
                  }}
                >
                  <FaFileExport /> Export Excel
                </button>
              )}
            </div>

            {/* Filters */}
            <div style={{ marginBottom: "32px", display: "flex", gap: "20px", flexWrap: "wrap" }}>
              <div style={{ position: "relative", flex: "1", minWidth: "350px" }}>
                <FaSearch style={{ position: "absolute", left: "20px", top: "50%", transform: "translateY(-50%)", color: "#9ca3af", fontSize: "20px" }} />
                <input
                  type="text"
                  placeholder="Search by Job/Project Title..."
                  value={allocationTitleFilter}
                  onChange={(e) => setAllocationTitleFilter(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "16px 20px 16px 60px",
                    borderRadius: "16px",
                    border: "2px solid #e2e8f0",
                    fontSize: "15px",
                  }}
                />
              </div>
              <div style={{ position: "relative", flex: "1", minWidth: "350px" }}>
                <FaSearch style={{ position: "absolute", left: "20px", top: "50%", transform: "translateY(-50%)", color: "#9ca3af", fontSize: "20px" }} />
                <input
                  type="text"
                  placeholder="Search by Company..."
                  value={allocationCompanyFilter}
                  onChange={(e) => setAllocationCompanyFilter(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "16px 20px 16px 60px",
                    borderRadius: "16px",
                    border: "2px solid #e2e8f0",
                    fontSize: "15px",
                  }}
                />
              </div>
              {(allocationTitleFilter || allocationCompanyFilter || allocationDateRange) && (
                <button
                  onClick={() => {
                    setAllocationTitleFilter("");
                    setAllocationCompanyFilter("");
                    setAllocationDateRange(null);
                  }}
                  style={{
                    padding: "16px 32px",
                    backgroundColor: "#ef4444",
                    color: "white",
                    border: "none",
                    borderRadius: "16px",
                    fontWeight: "600",
                    cursor: "pointer",
                  }}
                >
                  Clear
                </button>
              )}
            </div>

            {/* Table */}
            {(() => {
              const filtered = filteredAllAllocations;

              return (
                <div style={{ maxHeight: "500px", overflowY: "auto", border: "2px solid #e2e8f0", borderRadius: "16px", padding: "10px", backgroundColor: "white" }}>
                  {filtered.length === 0 ? (
                    <p style={{ textAlign: "center", padding: "60px", color: "#888", fontSize: "16px" }}>
                      {allAllocations.length === 0 ? "No allocations yet." : "No matching allocations."}
                    </p>
                  ) : (
                    <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: "0 10px" }}>
                      <thead>
                        <tr style={{ backgroundColor: "#f8fafc", position: "sticky", top: 0, zIndex: 1 }}>
                          <th style={{ padding: "16px", textAlign: "left", fontWeight: "700" }}>Member</th>
                          <th style={{ padding: "16px", textAlign: "left", fontWeight: "700" }}>Requirement</th>
                          <th style={{ padding: "16px", textAlign: "left", fontWeight: "700" }}>Company</th>
                          <th style={{ padding: "16px", textAlign: "left", fontWeight: "700" }}>Type</th>
                          <th style={{ padding: "16px", textAlign: "left", fontWeight: "700" }}>Phone</th>
                          <th style={{ padding: "16px", textAlign: "left", fontWeight: "700" }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filtered.map((alloc, allocIndex) => {
                          const job = requirementsData.find((j) => j.id === alloc.jobId);
                          const member = allAllocationMemberRecords[allocIndex];
                          return (
                            <tr key={alloc.id} style={{ backgroundColor: "white", boxShadow: "0 2px 10px rgba(0,0,0,0.05)", borderRadius: "12px" }}>
                              <td style={{ padding: "16px", borderTopLeftRadius: "12px", borderBottomLeftRadius: "12px" }}>
                                <strong style={{ color: "#1f2937" }}>{member.name}</strong>
                              </td>
                              <td style={{ padding: "16px" }}>{job?.title || "—"}</td>
                              <td style={{ padding: "16px" }}>{job?.company || "—"}</td>
                              <td style={{ padding: "16px" }}>
                                <span
                                  style={{
                                    background: getTypeSolidColor(job?.type),
                                    color: "white",
                                    padding: "6px 12px",
                                    borderRadius: "20px",
                                    fontSize: "13px",
                                    fontWeight: "600",
                                  }}
                                >
                                  {getTypeLabel(job?.type)}
                                </span>
                              </td>
                              <td style={{ padding: "16px" }}>{member.phone}</td>
                              <td style={{ padding: "16px", borderTopRightRadius: "12px", borderBottomRightRadius: "12px" }}>
                                <div style={{ display: "flex", gap: "12px" }}>
                                  <button
                                    onClick={() => openMemberDetail(allAllocationMemberRecords, allocIndex)}
                                    style={{
                                      background: "#c2d45e",
                                      color: "#243014",
                                      border: "none",
                                      padding: "8px 16px",
                                      borderRadius: "20px",
                                      fontSize: "13px",
                                      fontWeight: "600",
                                    }}
                                  >
                                    <FaEye /> View
                                  </button>
                                  <button
                                    onClick={() => {
                                      setAllocationToDelete({
                                        allocationId: alloc.id,
                                        memberName: member.name,
                                        requirementTitle: job?.title || "Unknown Requirement",
                                      });
                                      setShowDeleteConfirmModal(true);
                                    }}
                                    style={{
                                      background: "#fee2e2",
                                      color: "#dc2626",
                                      border: "2px solid #fecaca",
                                      padding: "8px 16px",
                                      borderRadius: "20px",
                                      fontSize: "13px",
                                      fontWeight: "600",
                                    }}
                                  >
                                    <FaTrashAlt /> Remove
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              );
            })()}

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "40px" }}>
              <button
                onClick={() => { setShowAllAllocationsModal(false); setAllocationDateRange(null); }}
                style={{
                  padding: "12px 24px",
                  backgroundColor: "#e5e7eb",
                  color: "#1f2937",
                  borderRadius: "30px",
                  border: "none",
                  fontWeight: "600",
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MEMBER DETAIL MODAL */}
      {showMemberDetailModal && selectedMember && (
        <div
          className="modal-overlay"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1100,
          }}
          onClick={() => setShowMemberDetailModal(false)}
        >
          <div
            style={{
              background: "white",
              borderRadius: "20px",
              padding: "40px",
              width: "90vw",
              maxWidth: "1000px",
              maxHeight: "85vh",
              overflowY: "auto",
              boxShadow: "0 10px 40px rgba(0,0,0,0.2)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "16px", marginBottom: "24px" }}>
              <h2 style={{ fontSize: "28px", marginBottom: 0, color: "#1f2937" }}>
                Member Details: <strong>{selectedMember.name}</strong>
              </h2>
              {memberDetailNav && (
                <RecordPager
                  index={memberDetailNav.index}
                  total={memberDetailNav.list.length}
                  onPrev={() => goToMemberDetail(memberDetailNav.index - 1)}
                  onNext={() => goToMemberDetail(memberDetailNav.index + 1)}
                />
              )}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: "20px" }}>
              <div style={{ backgroundColor: "#f9fafb", padding: "16px", borderRadius: "12px" }}>
                <strong style={{ color: "#5f6f14" }}>Name:</strong> {selectedMember.name}
              </div>
              <div style={{ backgroundColor: "#f9fafb", padding: "16px", borderRadius: "12px" }}>
                <strong style={{ color: "#5f6f14" }}>Email:</strong> {selectedMember.email || "—"}
              </div>
              <div style={{ backgroundColor: "#f9fafb", padding: "16px", borderRadius: "12px" }}>
                <strong style={{ color: "#5f6f14" }}>Phone:</strong> {selectedMember.phone || "—"}
              </div>
              <div style={{ backgroundColor: "#f9fafb", padding: "16px", borderRadius: "12px" }}>
                <strong style={{ color: "#5f6f14" }}>Designation:</strong> {selectedMember.designation || "—"}
              </div>
              <div style={{ backgroundColor: "#f9fafb", padding: "16px", borderRadius: "12px" }}>
                <strong style={{ color: "#5f6f14" }}>Gender:</strong> {selectedMember.gender || "—"}
              </div>
              <div style={{ backgroundColor: "#f9fafb", padding: "16px", borderRadius: "12px" }}>
                <strong style={{ color: "#5f6f14" }}>City:</strong> {selectedMember.city || "—"}
              </div>
              <div style={{ backgroundColor: "#f9fafb", padding: "16px", borderRadius: "12px" }}>
                <strong style={{ color: "#5f6f14" }}>State:</strong> {selectedMember.state || "—"}
              </div>
              <div style={{ backgroundColor: "#f9fafb", padding: "16px", borderRadius: "12px" }}>
                <strong style={{ color: "#5f6f14" }}>Category:</strong> {getMemberCategory(selectedMember) || "—"}
              </div>
              <div style={{ backgroundColor: "#f9fafb", padding: "16px", borderRadius: "12px" }}>
                <strong style={{ color: "#5f6f14" }}>Service:</strong> {selectedMember.service || "—"}
              </div>
              <div style={{ backgroundColor: "#f9fafb", padding: "16px", borderRadius: "12px" }}>
                <strong style={{ color: "#5f6f14" }}>Rank:</strong> {selectedMember.rank || "—"}
              </div>
              <div style={{ backgroundColor: "#f9fafb", padding: "16px", borderRadius: "12px" }}>
                <strong style={{ color: "#5f6f14" }}>Level:</strong> {selectedMember.level || "—"}
              </div>
              {selectedMember.resume_fileurl && (
                <div style={{ backgroundColor: "#f9fafb", padding: "16px", borderRadius: "12px" }}>
                  <strong style={{ color: "#5f6f14" }}>Resume:</strong>{" "}
                  <a
                    href={selectedMember.resume_fileurl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "#5f6f14", textDecoration: "underline" }}
                  >
                    View Resume
                  </a>
                </div>
              )}
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "40px" }}>
              <button
                onClick={() => setShowMemberDetailModal(false)}
                style={{
                  padding: "12px 24px",
                  backgroundColor: "#e5e7eb",
                  color: "#1f2937",
                  borderRadius: "30px",
                  border: "none",
                  fontWeight: "600",
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STATS DETAIL MODAL */}
      {showStatsModal && (
        <div
          className="modal-overlay"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1100,
          }}
          onClick={() => setShowStatsModal(false)}
        >
          <div
            style={{
              background: "white",
              borderRadius: "20px",
              padding: "40px",
              width: "90vw",
              maxWidth: "900px",
              maxHeight: "85vh",
              overflowY: "auto",
              boxShadow: "0 10px 40px rgba(0,0,0,0.2)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 style={{ fontSize: "28px", marginBottom: "24px", color: "#1f2937" }}>
              {statsModalType === "total" && "All Requirements"}
              {statsModalType === "active" && "Open Requirements"}
              {statsModalType === "completed" && "Closed Requirements"}
            </h2>

            <div
              style={{
                maxHeight: "500px",
                overflowY: "auto",
                border: "2px solid #e2e8f0",
                borderRadius: "16px",
                padding: "20px",
                backgroundColor: "white",
              }}
            >
              {(() => {
                const list =
                  statsModalType === "total"
                    ? filteredStatsRequirements
                    : statsModalType === "active"
                    ? filteredStatsRequirements.filter((r) => r.status === "active")
                    : filteredStatsRequirements.filter((r) => r.status === "completed");

                return list.length === 0 ? (
                  <p style={{ textAlign: "center", color: "#888", fontSize: "16px" }}>No requirements found.</p>
                ) : (
                  <ul style={{ listStyle: "none", padding: 0 }}>
                    {list.map((req) => (
                      <li
                        key={req.id}
                        style={{
                          padding: "16px 0",
                          borderBottom: "1px solid #eee",
                          fontSize: "16px",
                          color: "#374151",
                        }}
                      >
                        <strong>{req.title}</strong> — {req.company} (
                        <span style={{ color: req.status === "active" ? "#22c55e" : "#ef4444" }}>
                          {req.status === "active" ? "Open" : "Closed"}
                        </span>
                        )
                      </li>
                    ))}
                  </ul>
                );
              })()}
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "40px" }}>
              <button
                onClick={() => setShowStatsModal(false)}
                style={{
                  padding: "12px 24px",
                  backgroundColor: "#e5e7eb",
                  color: "#1f2937",
                  borderRadius: "30px",
                  border: "none",
                  fontWeight: "600",
                  cursor: "pointer",
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ──────────── APPLICANTS MODAL ──────────── */}
      {showApplicantsModal && (
        <div
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.65)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1200, padding: "16px" }}
          onClick={() => { setShowApplicantsModal(false); setSelectedApplicant(null); }}
        >
          <div
            style={{ background: "#fff", borderRadius: "18px", width: "min(1100px,96vw)", height: "88vh", display: "flex", flexDirection: "column", boxShadow: "0 20px 60px rgba(0,0,0,0.25)", overflow: "hidden" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div style={{ background: "#c2d45e", padding: "18px 24px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexShrink: 0 }}>
              <div>
                <div style={{ fontSize: "11px", color: "rgba(36,48,20,0.75)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "2px" }}>
                  {getTypeLabel(applicantsReq?.type)} Applicants
                </div>
                <h2 style={{ margin: 0, color: "#243014", fontSize: "18px", fontWeight: 700 }}>
                  {applicantsReq?.title}
                  {!applicantsLoading && (
                    <span style={{ marginLeft: "10px", fontSize: "14px", background: "rgba(36,48,20,0.12)", padding: "2px 10px", borderRadius: "20px" }}>
                      {applicants.length} applicant{applicants.length !== 1 ? "s" : ""}
                    </span>
                  )}
                </h2>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", flexShrink: 0 }}>
                {!applicantsLoading && applicants.length > 0 && (
                  <button
                    onClick={exportApplicantsToXLSX}
                    title="Export Sr No, Name, Email, Mobile, Location & Category of all applicants"
                    style={{
                      background: "rgba(36,48,20,0.12)",
                      border: "none",
                      borderRadius: "20px",
                      color: "#243014",
                      fontSize: "13px",
                      fontWeight: 700,
                      padding: "8px 16px",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                    }}
                  >
                    <FaFileExport /> Export Excel
                  </button>
                )}
                <button onClick={() => { setShowApplicantsModal(false); setSelectedApplicant(null); }}
                  style={{ background: "rgba(36,48,20,0.12)", border: "none", borderRadius: "50%", width: "36px", height: "36px", color: "#243014", fontSize: "20px", cursor: "pointer", flexShrink: 0 }}>
                  ×
                </button>
              </div>
            </div>

            {/* Body: two-panel layout */}
            <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>

              {/* Left: Applicant list */}
              <div style={{ width: selectedApplicant ? "340px" : "100%", flexShrink: 0, borderRight: selectedApplicant ? "1px solid #e5e7eb" : "none", overflowY: "auto", background: "#f8fafc" }}>
                {applicantsLoading ? (
                  <div style={{ padding: "24px" }}>
                    <SkeletonLoader rows={4} compact label="Loading applicants…" />
                  </div>
                ) : applicants.length === 0 ? (
                  <div style={{ padding: "48px", textAlign: "center", color: "#9ca3af" }}>
                    <FaUsers style={{ fontSize: "40px", marginBottom: "12px", opacity: 0.4 }} />
                    <p style={{ margin: 0, fontSize: "15px" }}>No applicants yet</p>
                  </div>
                ) : (
                  <>
                  {(applicantCityOptions.length > 1 || applicantsSearchOption) && (
                    <div style={{ position: "sticky", top: 0, zIndex: 1, background: "#f8fafc", borderBottom: "1px solid #e5e7eb", padding: "10px 18px", display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                      <CityFilterSelect options={applicantCityOptions} value={applicantsCityFilter} onChange={(city) => { setApplicantsCityFilter(city); setSelectedApplicant(null); }} total={applicants.length} searchOption={applicantsSearchOption} />
                      {applicantsCityFilter && (
                        <span style={{ fontSize: "12.5px", color: "#64748b" }}>Showing {visibleApplicants.length} of {applicants.length}</span>
                      )}
                    </div>
                  )}
                  {visibleApplicants.map((app, idx) => {
                    const form = app.parsedForm ?? {};
                    const profile = app.profile ?? members.find((m) => m.id === app.userId);
                    const name = form.personalInfo?.fullName ?? profile?.name ?? app.userId ?? `Applicant #${idx + 1}`;
                    const email = form.personalInfo?.email ?? profile?.email ?? "—";
                    const phone = form.personalInfo?.phone ?? profile?.phone ?? "—";
                    const role = form.jobInsights?.targetRole ?? form.personalInfo?.location ?? "";
                    const exp = form.totalYearsExperience ?? "";
                    const appliedAt = app.applied_at?.toDate
                      ? formatDateDDMMMYYYY(app.applied_at)
                      : "—";
                    const isSelected = selectedApplicant?._key === app._key;

                    return (
                      <div
                        key={app._key}
                        onClick={() => setSelectedApplicant(isSelected ? null : app)}
                        style={{
                          padding: "14px 18px",
                          borderBottom: "1px solid #e9ecef",
                          cursor: "pointer",
                          background: isSelected ? "#f1f6d6" : "#fff",
                          borderLeft: isSelected ? "3px solid #c2d45e" : "3px solid transparent",
                          transition: "background 0.15s",
                        }}
                      >
                        <div style={{ fontWeight: 700, fontSize: "14px", color: "#1a2332", marginBottom: "2px" }}>{name}</div>
                        <div style={{ fontSize: "12.5px", color: "#475569", marginBottom: "4px" }}>{email}</div>
                        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                          {phone !== "—" && <span style={{ fontSize: "12px", color: "#64748b" }}>{phone}</span>}
                          {exp && <span style={{ fontSize: "11px", background: "#e0f2fe", color: "#0369a1", padding: "2px 8px", borderRadius: "999px", fontWeight: 600 }}>{exp}</span>}
                          <span style={{ fontSize: "11px", color: "#9ca3af", marginLeft: "auto" }}>Applied {appliedAt}</span>
                        </div>
                        {role && <div style={{ fontSize: "11.5px", color: "#5f6f14", marginTop: "4px", fontWeight: 600 }}>{role}</div>}
                        {app.applied_city && (
                          <div style={{ fontSize: "11.5px", color: "#334155", marginTop: "4px" }}>
                            Applied for city: <strong>{app.applied_city}</strong>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  </>
                )}
              </div>

              {/* Right: Applicant detail — selectedApplicant matched by _key (unique Firestore path) */}
              {selectedApplicant && (() => {
                const form = selectedApplicant.parsedForm ?? {};
                const pi = form.personalInfo ?? {};
                const skills = form.skills ?? {};
                const exp = form.experience ?? [];
                const edu = form.education ?? [];
                const projs = form.projects ?? [];
                const insights = form.jobInsights ?? {};
                const appliedAt = formatDateTimeDDMMMYYYY(selectedApplicant.applied_at, "—");

                const Section = ({ title, children }) => (
                  <div style={{ marginBottom: "20px" }}>
                    <div style={{ fontSize: "11px", fontWeight: 700, color: "#5f6f14", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "8px", borderBottom: "1.5px solid #f1f6d6", paddingBottom: "4px" }}>{title}</div>
                    {children}
                  </div>
                );

                const TagList = ({ items }) => (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    {(items || []).filter(Boolean).map((item, i) => (
                      <span key={i} style={{ background: "#f1f5f9", color: "#334155", padding: "3px 10px", borderRadius: "999px", fontSize: "12px", fontWeight: 600 }}>{item}</span>
                    ))}
                  </div>
                );

                return (
                  <div style={{ flex: 1, overflowY: "auto", padding: "22px 24px" }}>
                    {/* Profile header */}
                    <div style={{ background: "linear-gradient(135deg,#c2d45e,#aabd3f)", borderRadius: "12px", padding: "18px 20px", marginBottom: "20px", color: "#243014" }}>
                      <div style={{ fontSize: "20px", fontWeight: 700, marginBottom: "4px" }}>{pi.fullName || "—"}</div>
                      <div style={{ fontSize: "13px", opacity: 0.9, marginBottom: "8px" }}>{pi.location || ""}</div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "16px", fontSize: "12.5px" }}>
                        {pi.email && <span>✉ {pi.email}</span>}
                        {pi.phone && <span>📞 {pi.phone}</span>}
                        {pi.linkedin && <span>🔗 {pi.linkedin}</span>}
                      </div>
                      <div style={{ marginTop: "8px", display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        {insights.targetRole && <span style={{ background: "rgba(255,255,255,0.2)", borderRadius: "999px", padding: "3px 12px", fontSize: "12px", fontWeight: 700 }}>{insights.targetRole}</span>}
                        {insights.seniorityLevel && <span style={{ background: "rgba(255,255,255,0.15)", borderRadius: "999px", padding: "3px 12px", fontSize: "12px" }}>{insights.seniorityLevel}</span>}
                        {form.totalYearsExperience && <span style={{ background: "rgba(255,255,255,0.15)", borderRadius: "999px", padding: "3px 12px", fontSize: "12px" }}>{form.totalYearsExperience} experience</span>}
                      </div>
                    </div>

                    <div style={{ fontSize: "11.5px", color: "#64748b", marginBottom: "16px" }}>
                      Applied on: <strong>{appliedAt}</strong>
                      {selectedApplicant.applied_city && (
                        <> · Applied for city: <strong>{selectedApplicant.applied_city}</strong></>
                      )}
                    </div>

                    {form.summary && (
                      <Section title="Summary">
                        <p style={{ fontSize: "13px", color: "#374151", lineHeight: 1.65, margin: 0 }}>{form.summary}</p>
                      </Section>
                    )}

                    {(skills.technical?.length || skills.tools?.length || skills.soft?.length) ? (
                      <Section title="Skills">
                        {skills.technical?.length > 0 && <div style={{ marginBottom: "8px" }}><div style={{ fontSize: "11px", color: "#6b7280", marginBottom: "4px" }}>Technical</div><TagList items={skills.technical} /></div>}
                        {skills.tools?.length > 0 && <div style={{ marginBottom: "8px" }}><div style={{ fontSize: "11px", color: "#6b7280", marginBottom: "4px" }}>Tools</div><TagList items={skills.tools} /></div>}
                        {skills.soft?.length > 0 && <div><div style={{ fontSize: "11px", color: "#6b7280", marginBottom: "4px" }}>Soft Skills</div><TagList items={skills.soft} /></div>}
                      </Section>
                    ) : null}

                    {exp.length > 0 && (
                      <Section title="Experience">
                        {exp.map((e, i) => (
                          <div key={i} style={{ marginBottom: "12px", paddingLeft: "12px", borderLeft: "2px solid #f1f6d6" }}>
                            <div style={{ fontWeight: 700, fontSize: "13.5px", color: "#1a2332" }}>{e.jobTitle} <span style={{ fontWeight: 400, color: "#6b7280" }}>@ {e.company}</span></div>
                            <div style={{ fontSize: "12px", color: "#9ca3af", margin: "2px 0 4px" }}>{e.startDate} – {e.endDate || "Present"} · {e.location || ""}</div>
                            {e.achievements?.length > 0 && (
                              <ul style={{ margin: "4px 0 0 16px", padding: 0, fontSize: "12.5px", color: "#374151" }}>
                                {e.achievements.map((a, j) => <li key={j} style={{ marginBottom: "2px" }}>{a}</li>)}
                              </ul>
                            )}
                          </div>
                        ))}
                      </Section>
                    )}

                    {edu.length > 0 && (
                      <Section title="Education">
                        {edu.map((e, i) => (
                          <div key={i} style={{ marginBottom: "8px", display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                            <div>
                              <div style={{ fontWeight: 600, fontSize: "13px", color: "#1a2332" }}>{e.degree} in {e.fieldOfStudy}</div>
                              <div style={{ fontSize: "12px", color: "#6b7280" }}>{e.institution}</div>
                            </div>
                            {e.endYear && <span style={{ fontSize: "12px", color: "#9ca3af", whiteSpace: "nowrap" }}>{e.endYear}</span>}
                          </div>
                        ))}
                      </Section>
                    )}

                    {projs.length > 0 && (
                      <Section title="Projects">
                        {projs.map((p, i) => (
                          <div key={i} style={{ marginBottom: "10px" }}>
                            <div style={{ fontWeight: 600, fontSize: "13px", color: "#1a2332" }}>{p.title}</div>
                            {p.description && <p style={{ margin: "3px 0 4px", fontSize: "12.5px", color: "#374151", lineHeight: 1.55 }}>{p.description}</p>}
                            {p.technologies?.length > 0 && <TagList items={p.technologies} />}
                          </div>
                        ))}
                      </Section>
                    )}

                    {insights.primaryTechStack?.length > 0 && (
                      <Section title="Recommended Job Titles">
                        <TagList items={insights.recommendedJobTitles} />
                      </Section>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
