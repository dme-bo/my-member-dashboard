// In-memory cache for the Applications pages (TCS, Recruitment, Projects).
// Each loader shares one in-flight request and reuses its result for TTL_MS,
// so switching between these tabs (or back to one) doesn't refetch everything.
// A failed request is dropped from the cache so the next visit retries.
// The pages only write notes (interactions sub-collections), never the listed
// rows, so serving cached rows for a few minutes is safe.
import { collection, db, getDocs, orderBy, query } from "../firestoreClient";
import { fetchJobApplicationRows, fetchProjectApplicationRows } from "./applicationSources";

const TTL_MS = 5 * 60 * 1000;

const cached = (fetcher) => {
  let entry = null; // { at, promise }
  return () => {
    if (entry && Date.now() - entry.at < TTL_MS) return entry.promise;
    const promise = fetcher();
    entry = { at: Date.now(), promise };
    promise.catch(() => {
      entry = null;
    });
    return promise;
  };
};

const fetchCollectionRows = (name) => async () => {
  const snapshot = await getDocs(query(collection(db, name), orderBy("created_time", "desc")));
  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
};

// Legacy applicant collections.
export const loadJobsUsersMaster = cached(fetchCollectionRows("jobsusersmaster"));
export const loadProjectUsersMaster = cached(fetchCollectionRows("projectusersmaster"));

// Member-app applications (shared by the TCS and Projects pages).
export const loadJobApplicationRows = cached(fetchJobApplicationRows);
export const loadProjectApplicationRows = cached(fetchProjectApplicationRows);

// External recruitment tracker feed (~2.4 MB, ~40 s upstream). Returns the raw
// candidate records; used by the Recruitment page and the member engagement counts.
export const loadCandidateStatusRecords = cached(async () => {
  const response = await fetch("/api/candidate-status");
  if (!response.ok) throw new Error(`candidate-status ${response.status}`);
  const body = await response.json();
  return Array.isArray(body?.candidates) ? body.candidates : [];
});
