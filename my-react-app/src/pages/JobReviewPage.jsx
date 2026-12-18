// src/pages/JobReviewPage.jsx
// Community Job Review: jobs found every night (9–10 PM IST) by the AI job search
// (/api/fetch-community-jobs: Tavily web search + Gemini extraction). Any user can review a job,
// correct its details, and approve it — approving publishes it to
// `communityjobs` (Open, not draft), which members see — or reject it.
//
//   communityjobreview/{id}            suggested job { status: pending|approved|rejected, fetchDate, … }
//   communityjobfetchruns/{YYYY-MM-DD} one per nightly run
import { useCallback, useEffect, useMemo, useState } from "react";
import { FaExternalLinkAlt, FaSyncAlt, FaTimes, FaExclamationTriangle } from "react-icons/fa";
import { addDoc, collection, db, doc, getDoc, getDocs, query, updateDoc, where } from "../firestoreClient";

const REVIEW = "communityjobreview";
const RUNS = "communityjobfetchruns";
const DEFAULT_LOGO =
  "https://firebasestorage.googleapis.com/v0/b/briskoliveresourcemangement.appspot.com/o/defaults%2FDefaultCompanyLogo_grey_150px_150px.jpg?alt=media&token=1636441e-b610-43d9-b7eb-9d694f56e1d4";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ALL_DATES = "all";

const todayKey = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); // India date
const parseKey = (key) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || "");
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
};
const showDate = (key) => {
  const d = parseKey(key);
  return d ? `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : "";
};
const showDay = (key) => {
  const d = parseKey(key);
  return d ? `${WEEKDAYS[d.getUTCDay()]}, ${showDate(key)}` : "";
};
const daysLeft = (lastDate) => {
  const end = parseKey(lastDate);
  const now = parseKey(todayKey());
  return end && now ? Math.round((end - now) / 86400000) : null;
};
const isExpired = (job) => {
  const left = daysLeft(job.lastDate);
  return left !== null && left < 0;
};
// communityjobs stores job_postedon as "dd-MMM-yyyy".
const postedOnToday = () => {
  const d = parseKey(todayKey());
  return `${String(d.getUTCDate()).padStart(2, "0")}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
};

const TABS = [
  { key: "pending", label: "To review" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
  { key: "all", label: "All" },
];

const EDIT_FIELDS = [
  ["organisation", "Organisation"],
  ["posts", "Posts"],
  ["location", "Location"],
  ["vacancies", "No. of posts", "number"],
  ["qualification", "Qualification"],
  ["ageLimit", "Age limit"],
  ["salary", "Salary"],
  ["lastDate", "Last date to apply", "date"],
  ["esmNote", "Ex-servicemen note"],
  ["applyLink", "Apply link", "url"],
];

// The communityjobs document members see.
function toCommunityJob(job) {
  const details = [
    job.vacancies ? `Vacancies: ${job.vacancies}` : "",
    job.qualification ? `Qualification: ${job.qualification}` : "",
    job.ageLimit ? `Age limit: ${job.ageLimit}` : "",
    job.salary ? `Salary: ${job.salary}` : "",
    job.lastDate ? `Last date to apply: ${showDate(job.lastDate)}` : "",
    job.esmNote ? `Ex-servicemen: ${job.esmNote}` : "",
    job.sourceUrl ? `Official notice: ${job.sourceUrl}` : "",
  ].filter(Boolean);
  return {
    job_org_type: job.orgType === "Government" ? "Government" : "Company",
    job_company: job.organisation,
    job_designation: job.posts,
    job_location: job.location,
    job_experience_required: "",
    job_education_qualification: job.qualification || "",
    job_salary_minimum: 0,
    job_salary_maximum: 0,
    job_working_days: "",
    job_shift_time: "",
    job_description: [job.summary, details.join("\n")].filter(Boolean).join("\n\n"),
    job_howtoapply: job.lastDate
      ? `Apply as per the official notification before ${showDate(job.lastDate)}.`
      : "Apply as per the official notification.",
    job_apply_link: job.applyLink || job.sourceUrl || "",
    job_postedon: postedOnToday(),
    job_status: "Open",
    job_isdraft: false,
    job_logo: DEFAULT_LOGO,
    job_source: "ai-job-search",
    job_last_date: job.lastDate || "",
    job_review_id: job.id,
  };
}

function DaysBadge({ job }) {
  const left = daysLeft(job.lastDate);
  if (left === null) return <span className="jr-badge grey">Date not found</span>;
  if (left < 0) return <span className="jr-badge grey">Closed</span>;
  const tone = left <= 3 ? "red" : left <= 14 ? "amber" : "green";
  return <span className={`jr-badge ${tone}`}>{left === 0 ? "Last day" : `${left} day${left === 1 ? "" : "s"} left`}</span>;
}

export default function JobReviewPage() {
  const [runs, setRuns] = useState([]);
  const [date, setDate] = useState("");
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("pending");
  const [open, setOpen] = useState(null); // job being reviewed (editable copy)
  const [saving, setSaving] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [fetching, setFetching] = useState(false);
  const [notice, setNotice] = useState(null); // { type, text }

  const loadRuns = useCallback(async () => {
    const snap = await getDocs(collection(db, RUNS));
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.id.localeCompare(a.id));
    setRuns(list);
    return list;
  }, []);

  const loadJobs = useCallback(async (forDate) => {
    setLoading(true);
    setError("");
    try {
      const ref = collection(db, REVIEW);
      const since = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
      const snap = await getDocs(forDate === ALL_DATES ? query(ref, where("fetchDate", ">=", since)) : query(ref, where("fetchDate", "==", forDate)));
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (a.lastDate || "9999").localeCompare(b.lastDate || "9999"));
      setJobs(list);
    } catch (e) {
      console.error("Error loading job review list:", e);
      setError("Could not load jobs. Please try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const list = await loadRuns();
        const first = list[0]?.id || todayKey();
        setDate(first);
        await loadJobs(first);
      } catch (e) {
        console.error(e);
        setError("Could not load jobs. Please try again.");
        setLoading(false);
      }
    })();
  }, [loadRuns, loadJobs]);

  const changeDate = (value) => {
    setDate(value);
    loadJobs(value);
  };

  const counts = useMemo(() => {
    const c = { pending: 0, approved: 0, rejected: 0, all: jobs.length };
    jobs.forEach((j) => {
      if (j.status === "pending" && !isExpired(j)) c.pending += 1;
      if (j.status === "approved") c.approved += 1;
      if (j.status === "rejected") c.rejected += 1;
    });
    return c;
  }, [jobs]);

  const shown = useMemo(
    () => jobs.filter((j) => (tab === "all" ? true : tab === "pending" ? j.status === "pending" && !isExpired(j) : j.status === tab)),
    [jobs, tab]
  );

  const patchLocal = (id, fields) => setJobs((list) => list.map((j) => (j.id === id ? { ...j, ...fields } : j)));

  const fetchNow = async () => {
    setFetching(true);
    setNotice({ type: "info", text: "Searching the internet for jobs… this usually takes 1–3 minutes." });
    try {
      const response = await fetch("/api/fetch-community-jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.details || data.error || "Job search failed.");
      setNotice({
        type: data.errors?.length ? "error" : "success",
        text: `Found ${data.found} jobs · ${data.new} new · ${data.alreadyFound} already found earlier${data.errors?.length ? ` · Problems: ${data.errors.join("; ")}` : ""}`,
      });
      await loadRuns();
      changeDate(data.date || todayKey());
    } catch (e) {
      setNotice({ type: "error", text: e.message });
    } finally {
      setFetching(false);
    }
  };

  const openReview = (job) => {
    setOpen({ ...job });
    setRejectReason(job.rejectReason || "");
  };

  const edited = (job) => {
    const original = jobs.find((j) => j.id === job.id) || {};
    return Object.fromEntries(
      EDIT_FIELDS.map(([key]) => [key, key === "vacancies" ? Number(job[key]) || 0 : String(job[key] ?? "").trim()]).filter(
        ([key, value]) => value !== (key === "vacancies" ? Number(original[key]) || 0 : String(original[key] ?? ""))
      )
    );
  };

  const approve = async () => {
    if (!open.organisation?.trim() || !open.posts?.trim()) {
      setNotice({ type: "error", text: "Organisation and posts are required." });
      return;
    }
    setSaving(true);
    try {
      const ref = doc(db, REVIEW, open.id);
      const current = await getDoc(ref);
      if (current.exists() && current.data().status === "approved") throw new Error("Someone has already approved this job.");
      const changes = edited(open);
      const job = { ...open, ...changes };
      const created = await addDoc(collection(db, "communityjobs"), toCommunityJob(job));
      const fields = { ...changes, status: "approved", reviewedAt: new Date().toISOString(), communityJobId: created.id, rejectReason: "" };
      await updateDoc(ref, fields);
      patchLocal(open.id, fields);
      setOpen(null);
      setNotice({ type: "success", text: `Published to Community Jobs: ${job.organisation} — ${job.posts}` });
    } catch (e) {
      setNotice({ type: "error", text: e.message || "Could not approve the job." });
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (status) => {
    setSaving(true);
    try {
      const fields = { ...edited(open), status, reviewedAt: new Date().toISOString(), rejectReason: status === "rejected" ? rejectReason.trim() : "" };
      await updateDoc(doc(db, REVIEW, open.id), fields);
      patchLocal(open.id, fields);
      setOpen(null);
    } catch (e) {
      setNotice({ type: "error", text: e.message || "Could not update the job." });
    } finally {
      setSaving(false);
    }
  };

  const run = runs.find((r) => r.id === date);

  return (
    <div className="jr-page">
      <style>{`
        .jr-page { padding: 24px 28px 40px; background: #f5f4ef; min-height: 100%; color: #1f2a16; font-family: inherit; }
        .jr-eyebrow { font-size: 12px; font-weight: 700; letter-spacing: .08em; color: #4b6a2b; text-transform: uppercase; }
        .jr-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
        .jr-head h1 { margin: 6px 0 4px; font-size: 28px; font-weight: 800; color: #1f2a16; }
        .jr-sub { color: #6b7160; font-size: 15px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .jr-sub select { border: 1px solid #d6d6cc; background: #fff; border-radius: 8px; padding: 5px 8px; font-size: 14px; color: #1f2a16; }
        .jr-btn { border: 1px solid #d6d6cc; background: #fff; color: #1f2a16; border-radius: 9px; padding: 8px 14px; font-size: 14px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
        .jr-btn:disabled { opacity: .55; cursor: default; }
        .jr-btn.primary { background: #4b6a2b; border-color: #4b6a2b; color: #fff; }
        .jr-btn.danger { color: #b42318; border-color: #f1c0bb; }
        .jr-stats { display: flex; gap: 22px; margin: 16px 0 14px; font-size: 15px; color: #6b7160; flex-wrap: wrap; }
        .jr-stats b { color: #1f2a16; }
        .jr-tabs { display: flex; gap: 8px; margin-bottom: 16px; flex-wrap: wrap; }
        .jr-tab { border: 1px solid #d6d6cc; background: #fff; border-radius: 999px; padding: 7px 15px; font-size: 14px; font-weight: 600; color: #1f2a16; cursor: pointer; }
        .jr-tab span { color: #8a8f7f; font-weight: 500; margin-left: 4px; }
        .jr-tab.on { background: #4b6a2b; border-color: #4b6a2b; color: #fff; }
        .jr-tab.on span { color: #dfe8d3; }
        .jr-list { display: flex; flex-direction: column; gap: 12px; max-width: 1150px; }
        .jr-card { background: #fff; border: 1px solid #e3e2da; border-radius: 12px; padding: 16px 20px; display: flex; gap: 16px; justify-content: space-between; }
        .jr-card-main { min-width: 0; }
        .jr-cat { font-size: 12px; font-weight: 700; letter-spacing: .06em; color: #4b6a2b; text-transform: uppercase; }
        .jr-esm { font-size: 12px; font-weight: 600; color: #2f5a8a; text-transform: none; letter-spacing: 0; }
        .jr-org { font-size: 18px; font-weight: 700; margin: 4px 0 2px; color: #1f2a16; }
        .jr-posts { font-size: 16px; color: #5d6352; }
        .jr-meta { display: flex; gap: 18px; margin-top: 8px; font-size: 14px; color: #6b7160; flex-wrap: wrap; }
        .jr-warn { color: #b45309; font-size: 12px; display: inline-flex; align-items: center; gap: 4px; }
        .jr-side { display: flex; flex-direction: column; align-items: flex-end; gap: 12px; flex-shrink: 0; }
        .jr-date { display: flex; align-items: center; gap: 8px; font-family: ui-monospace, Consolas, monospace; font-size: 15px; }
        .jr-badge { font-family: inherit; font-size: 13px; font-weight: 600; border-radius: 999px; padding: 3px 9px; white-space: nowrap; }
        .jr-badge.green { background: #dff1e3; color: #23753a; }
        .jr-badge.amber { background: #fbe9d0; color: #a35c0c; }
        .jr-badge.red { background: #fde2df; color: #b42318; }
        .jr-badge.grey { background: #eeede7; color: #6b7160; }
        .jr-state { font-size: 13px; font-weight: 700; }
        .jr-state.approved { color: #23753a; }
        .jr-state.rejected { color: #b42318; }
        .jr-empty { background: #fff; border: 1px dashed #d6d6cc; border-radius: 12px; padding: 36px; text-align: center; color: #6b7160; max-width: 1150px; }
        .jr-notice { border-radius: 10px; padding: 10px 14px; margin-bottom: 14px; font-size: 14px; max-width: 1150px; }
        .jr-notice.info { background: #eef4fb; color: #1d4f86; }
        .jr-notice.success { background: #e5f4e8; color: #1e6b33; }
        .jr-notice.error { background: #fde8e6; color: #9f1f14; }
        .jr-overlay { position: fixed; inset: 0; background: rgba(20,24,14,.5); display: flex; align-items: center; justify-content: center; z-index: 2500; padding: 16px; }
        .jr-modal { background: #fff; border-radius: 14px; width: min(760px, 100%); max-height: 90vh; display: flex; flex-direction: column; overflow: hidden; }
        .jr-modal-head { display: flex; justify-content: space-between; gap: 12px; padding: 16px 20px; border-bottom: 1px solid #e3e2da; }
        .jr-modal-head h3 { margin: 4px 0 0; font-size: 18px; }
        .jr-modal-body { padding: 16px 20px; overflow-y: auto; }
        .jr-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        .jr-field label { display: block; font-size: 12px; font-weight: 700; color: #5d6352; margin-bottom: 4px; }
        .jr-field input, .jr-field textarea { width: 100%; box-sizing: border-box; border: 1px solid #d6d6cc; border-radius: 8px; padding: 8px 10px; font-size: 14px; font-family: inherit; }
        .jr-links { display: flex; flex-direction: column; gap: 6px; margin: 14px 0; font-size: 14px; }
        .jr-links a { color: #2f5a8a; word-break: break-all; }
        .jr-modal-foot { display: flex; gap: 8px; justify-content: flex-end; padding: 14px 20px; border-top: 1px solid #e3e2da; flex-wrap: wrap; }
        .jr-close { background: none; border: none; cursor: pointer; color: #6b7160; padding: 4px; }
        @media (max-width: 720px) {
          .jr-page { padding: 16px; }
          .jr-card { flex-direction: column; }
          .jr-side { align-items: flex-start; }
          .jr-grid { grid-template-columns: 1fr; }
        }
      `}</style>

      <div className="jr-eyebrow">Brisk Olive · Community Jobs</div>
      <div className="jr-head">
        <div>
          <h1>Community Job Review</h1>
          <div className="jr-sub">
            <span>Jobs for</span>
            <select value={date} onChange={(e) => changeDate(e.target.value)} aria-label="Search date">
              {runs.length === 0 && <option value={date}>{showDay(date)}</option>}
              {runs.map((r) => (
                <option key={r.id} value={r.id}>{showDay(r.id)}</option>
              ))}
              <option value={ALL_DATES}>All dates (last 60 days)</option>
            </select>
            {run?.finishedAt && <span style={{ fontSize: 13 }}>· searched {new Date(run.finishedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</span>}
          </div>
        </div>
        <button type="button" className="jr-btn" onClick={fetchNow} disabled={fetching} title="Runs automatically every night at 9–10 PM">
          <FaSyncAlt size={12} /> {fetching ? "Searching…" : "Fetch jobs now"}
        </button>
      </div>

      <div className="jr-stats">
        <span><b>{jobs.length}</b> jobs</span>
        <span><b>{counts.pending}</b> to review</span>
        <span><b>{counts.approved}</b> approved</span>
        <span><b>{counts.rejected}</b> rejected</span>
      </div>

      {notice && <div className={`jr-notice ${notice.type}`} role="status">{notice.text}</div>}
      {run?.errors?.length > 0 && (
        <div className="jr-notice error">Some searches failed in this run: {run.errors.join("; ")}</div>
      )}

      <div className="jr-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={`jr-tab ${tab === t.key ? "on" : ""}`} onClick={() => setTab(t.key)}>
            {t.label}<span>{counts[t.key]}</span>
          </button>
        ))}
      </div>

      {error ? (
        <div className="jr-empty">{error}</div>
      ) : loading ? (
        <div className="jr-empty">Loading jobs…</div>
      ) : shown.length === 0 ? (
        <div className="jr-empty">
          {jobs.length === 0 ? "No jobs found for this date yet. The search runs every night at 9–10 PM, or use “Fetch jobs now”." : "Nothing here."}
        </div>
      ) : (
        <div className="jr-list">
          {shown.map((job) => (
            <div className="jr-card" key={job.id}>
              <div className="jr-card-main">
                <div className="jr-cat">
                  {job.categoryLabel || job.category}
                  {job.esmNote && <span className="jr-esm"> · {job.esmNote}</span>}
                </div>
                <div className="jr-org">{job.organisation}</div>
                <div className="jr-posts">{job.posts}</div>
                <div className="jr-meta">
                  {job.location && <span>{job.location}</span>}
                  {job.vacancies > 0 && <span>{job.vacancies} posts</span>}
                  {job.qualification && <span>{job.qualification}</span>}
                  {job.sourceStatus === "unreachable" && (
                    <span className="jr-warn"><FaExclamationTriangle size={11} /> Source link did not open — check before approving</span>
                  )}
                </div>
              </div>
              <div className="jr-side">
                <div className="jr-date">
                  {job.lastDate ? showDate(job.lastDate) : ""}
                  <DaysBadge job={job} />
                </div>
                {job.status !== "pending" && <span className={`jr-state ${job.status}`}>{job.status === "approved" ? "Approved · published" : "Rejected"}</span>}
                <button type="button" className="jr-btn primary" onClick={() => openReview(job)}>
                  {job.status === "pending" ? "Review" : "View"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {open && (
        <div className="jr-overlay" onClick={() => !saving && setOpen(null)}>
          <div className="jr-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Review job">
            <div className="jr-modal-head">
              <div>
                <div className="jr-cat">{open.categoryLabel || open.category} · found {showDate(open.fetchDate)}</div>
                <h3>{open.organisation || "Untitled"}</h3>
              </div>
              <button type="button" className="jr-close" onClick={() => setOpen(null)} disabled={saving} aria-label="Close"><FaTimes /></button>
            </div>
            <div className="jr-modal-body">
              <div className="jr-links">
                {open.sourceUrl && (
                  <a href={open.sourceUrl} target="_blank" rel="noopener noreferrer"><FaExternalLinkAlt size={11} /> Source page{open.sourceStatus === "unreachable" ? " (did not open when checked)" : ""}: {open.sourceUrl}</a>
                )}
                {open.applyLink && open.applyLink !== open.sourceUrl && (
                  <a href={open.applyLink} target="_blank" rel="noopener noreferrer"><FaExternalLinkAlt size={11} /> Apply link: {open.applyLink}</a>
                )}
                <span style={{ fontSize: 12, color: "#8a8f7f" }}>Found by AI search — open the source and check the details before approving.</span>
              </div>
              <div className="jr-grid">
                {EDIT_FIELDS.map(([key, label, type]) => (
                  <div className="jr-field" key={key}>
                    <label htmlFor={`jr-${key}`}>{label}</label>
                    <input
                      id={`jr-${key}`}
                      type={type || "text"}
                      value={open[key] ?? ""}
                      onChange={(e) => setOpen((o) => ({ ...o, [key]: e.target.value }))}
                      disabled={saving || open.status === "approved"}
                    />
                  </div>
                ))}
              </div>
              <div className="jr-field" style={{ marginTop: 12 }}>
                <label htmlFor="jr-summary">Summary</label>
                <textarea id="jr-summary" rows={4} value={open.summary || ""} onChange={(e) => setOpen((o) => ({ ...o, summary: e.target.value }))} disabled={saving || open.status === "approved"} />
              </div>
              {open.status !== "approved" && (
                <div className="jr-field" style={{ marginTop: 12 }}>
                  <label htmlFor="jr-reason">Reason for rejecting (optional)</label>
                  <input id="jr-reason" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} disabled={saving} placeholder="e.g. Fake / expired / duplicate / not relevant" />
                </div>
              )}
              {open.status === "approved" && (
                <div className="jr-notice success" style={{ marginTop: 14, marginBottom: 0 }}>Approved and published to Community Jobs{open.reviewedAt ? ` on ${new Date(open.reviewedAt).toLocaleString("en-IN")}` : ""}. Edit or archive it on the Community Jobs page.</div>
              )}
            </div>
            <div className="jr-modal-foot">
              {open.status === "pending" && (
                <>
                  <button type="button" className="jr-btn danger" onClick={() => setStatus("rejected")} disabled={saving}>Reject</button>
                  <button type="button" className="jr-btn primary" onClick={approve} disabled={saving}>{saving ? "Saving…" : "Approve & publish"}</button>
                </>
              )}
              {open.status === "rejected" && (
                <button type="button" className="jr-btn" onClick={() => setStatus("pending")} disabled={saving}>Move back to review</button>
              )}
              {open.status === "approved" && <button type="button" className="jr-btn" onClick={() => setOpen(null)}>Close</button>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
