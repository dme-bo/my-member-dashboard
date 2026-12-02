// Nightly AI job search for the Community Job Review page.
//
// 1. Tavily (web search API) searches the internet for each category — once
//    across all sites and once limited to trusted official sites — and returns
//    the text of the pages it found.
// 2. Gemini (plain request, no Google Search tool, so it works on a free key)
//    reads those pages and extracts the open jobs into a fixed format. It may only
//    use what is in the pages; every job must point at one of the pages found.
// 3. Results are cleaned up, de-duplicated against earlier nights and saved to
//    `communityjobreview` with status "pending" for a person to review. Approving
//    one (in the dashboard) publishes it to `communityjobs`, which members see.
//
//   communityjobreview/{id}            one suggested job (id = hash of org + last date / posts)
//   communityjobfetchruns/{YYYY-MM-DD} one run per night: counts per category, errors
//
// Env: TAVILY_API_KEY, GEMINI_API_KEY (both required),
//      GEMINI_JOBS_MODEL (optional, default gemini-3.5-flash-lite).
// Tavily free plan: 1,000 credits/month; this uses ~28 credits a night (~840/month) — see CATEGORIES.
import crypto from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";

export const REVIEW_COLLECTION = "communityjobreview";
export const RUNS_COLLECTION = "communityjobfetchruns";

const MODEL = process.env.GEMINI_JOBS_MODEL || "gemini-3.5-flash-lite";
const PARALLEL_CATEGORIES = 2; // keeps Gemini under per-minute limits
const MAX_JOBS_PER_CATEGORY = 20; // ~6 categories → ~50+ after clean-up
const PAGES_PER_GEMINI_CALL = 5; // small batches: the model reads each page properly
const GEMINI_MIN_GAP_MS = 4500; // ≤ ~13 calls a minute, inside the free per-minute limit
const RESULTS_PER_SEARCH = 10;
const MAX_PAGES_PER_CATEGORY = 30;
const PAGE_TEXT_LIMIT = 9000; // characters of each page passed to Gemini (listing pages hold many jobs)
const GEMINI_TIMEOUT_MS = 120_000;
const TAVILY_TIMEOUT_MS = 30_000;
const LINK_TIMEOUT_MS = 8_000;
const DEDUPE_LOOKBACK_DAYS = 60;
const IST_OFFSET_MS = 330 * 60 * 1000;
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// ---------- where to search ----------
// Each category runs several Tavily searches. `domains` limits a search to those
// sites; `dated: false` leaves the month/year off the query (job portals list
// current openings anyway, and a date in the query hurts their results).
// `extract: true` fetches the full text of pages a search only previewed (Tavily
// Extract, ~1 credit per 5 pages, max 10 pages a category).
// Add or remove sites here. 1 search = 1 Tavily credit; 24 searches + ~4 extract
// credits a night ≈ 840 a month of the free 1,000, leaving room for a few
// "Fetch jobs now" runs.

const COMMON_OFFICIAL = ["employmentnews.gov.in", "ncs.gov.in"];
// Private job portals (company job ads).
const PRIVATE_JOB_SITES = ["naukri.com", "in.indeed.com", "foundit.in", "shine.com", "timesjobs.com", "apna.co", "workindia.in", "glassdoor.co.in", "linkedin.com"];
// Sites that collect jobs for ex-servicemen, plus the official ESM bodies.
// DGR's own job-assistance pages (JCO/OR and officer vacancies) and ECHS adverts.
const ESM_OFFICIAL = ["dgrindia.gov.in", "echs.gov.in"];
const ESM_JOB_SITES = ["esminfoclub.com", "exservicemen.in", "indgovtjobs.in", "freejobalert.com", "mysarkarinaukri.com"];
// A source page that is itself a list of ex-servicemen jobs.
const ESM_LIST_PAGE_RE = /ex-?servicem|ex-?serviceman|\besm\b|ex-?army|veteran|sainik|dgrindia|echs/i;
// Large private security companies' career pages.
const SECURITY_COMPANIES = ["sisindia.com", "g4s.com", "topsgrp.com", "checkmateservices.com"];

export const CATEGORIES = [
  {
    key: "central",
    label: "Central Govt",
    orgType: "Government",
    brief: "Central Government recruitment: UPSC, SSC, Railways (RRB), central ministries and departments, central autonomous bodies, public sector banks, India Post.",
    searches: [
      { q: "central government recruitment notification UPSC SSC RRB bank apply online last date" },
      { q: "sarkari naukri central government vacancy latest notification apply online" },
      { q: "central government recruitment notification apply online", domains: [...COMMON_OFFICIAL, "upsc.gov.in", "ssc.gov.in", "ssc.nic.in", "rrbcdg.gov.in", "ibps.in", "indiapost.gov.in"] },
    ],
  },
  {
    key: "state",
    label: "State Govt & Police",
    orgType: "Government",
    brief: "State Government and Police recruitment in any Indian state or UT: state Public Service Commissions, subordinate service selection boards, state police (constable, SI), fire services, home guards, jail warders, forest guards.",
    searches: [
      { q: "state police constable recruitment PSC vacancy notification apply online last date" },
      { q: "state government jobs latest notification vacancy apply online home guard forest guard" },
    ],
  },
  {
    key: "psu",
    label: "PSU & Defence Civilian",
    orgType: "Government",
    brief: "PSUs and Defence civilian posts: central/state PSUs (e.g. BHEL, NTPC, ONGC, IOCL, BEL, HAL, Coal India), DRDO, ordnance/defence factories, MES, BRO, Army/Navy/Air Force civilian posts, CAPF (CRPF, BSF, CISF, ITBP, SSB, Assam Rifles).",
    searches: [
      { q: "PSU DRDO defence civilian CAPF recruitment notification apply online last date" },
      { q: "recruitment notification apply online", domains: [...COMMON_OFFICIAL, "drdo.gov.in", "bel-india.in", "hal-india.co.in", "bhel.com", "ntpc.co.in", "iocl.com", "cisf.gov.in", "crpf.gov.in", "bsf.gov.in", "bro.gov.in"] },
    ],
  },
  {
    key: "esm",
    label: "Ex-Servicemen",
    orgType: "Government",
    extract: true,
    brief: "Jobs for Ex-Servicemen (ESM), government or private: DGR sponsored security/re-employment schemes, Sainik Board vacancies, ECHS posts, posts reserved for ESM, Defence Security Corps, Territorial Army, and any job ad that invites ex-servicemen, ex-army, retired JCOs/officers or retired armed forces personnel.",
    searches: [
      { q: "ex-servicemen vacancy recruitment apply last date" },
      { q: "ex-servicemen re-employment ECHS DGR sponsored Sainik Board vacancy" },
      { q: "job vacancy for ex-servicemen JCO OR officers advertisement", domains: ESM_OFFICIAL, dated: false },
      { q: "ex-serviceman jobs latest vacancy", domains: ESM_JOB_SITES },
      { q: "ex-servicemen ex-army job opening", domains: PRIVATE_JOB_SITES, dated: false },
      { q: "retired army JCO officer job opening India", dated: false },
    ],
  },
  {
    key: "security",
    label: "Private Security",
    orgType: "Private",
    extract: true,
    brief: "Private security jobs suitable for ex-servicemen: security officer, security supervisor, security guard, armed guard/gunman, PSO, chief security officer, facility security roles at private security agencies (PSARA), corporates, hospitals, industries.",
    searches: [
      { q: "security officer security supervisor vacancy ex-servicemen apply" },
      { q: "security guard gunman job vacancy ex-servicemen walk-in interview" },
      { q: "security supervisor ex-serviceman job", domains: PRIVATE_JOB_SITES, dated: false },
      { q: "armed guard gunman PSO security officer job", domains: PRIVATE_JOB_SITES, dated: false },
      { q: "security jobs careers ex-servicemen", domains: SECURITY_COMPANIES, dated: false },
      { q: "chief security officer security manager job opening India", dated: false },
    ],
  },
  {
    key: "corporate",
    label: "Corporate",
    orgType: "Private",
    brief: "Private company jobs in roles ex-servicemen commonly take — administration, facility management, operations, logistics and supply chain, fleet/transport, HR, training, safety/EHS/fire, project or site supervision, drivers, field roles — including companies with veteran hiring programs. The ad does not need to mention ex-servicemen.",
    searches: [
      { q: "ex-servicemen veterans hiring corporate jobs India apply" },
      { q: "defence veterans job openings administration facility management logistics India" },
      { q: "ex-servicemen jobs administration operations", domains: PRIVATE_JOB_SITES, dated: false },
      { q: "veteran hiring program India ex-defence", domains: ["linkedin.com", "naukri.com", "foundit.in"], dated: false },
      { q: "facility manager admin manager logistics supervisor job opening", domains: PRIVATE_JOB_SITES, dated: false },
    ],
  },
];

// ---------- dates (India time) ----------

export const istDateKey = (epochMs = Date.now()) => new Date(epochMs + IST_OFFSET_MS).toISOString().slice(0, 10);
const isDateKey = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const monthYear = (dateKey) => `${MONTH_NAMES[Number(dateKey.slice(5, 7)) - 1]} ${dateKey.slice(0, 4)}`;

// ---------- helpers ----------

const text = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const longText = (v) => String(v ?? "").replace(/[ \t]+/g, " ").trim();
const url = (v) => {
  const s = text(v);
  return /^https?:\/\/[^\s]+$/i.test(s) ? s : "";
};
const norm = (s) => text(s).toLowerCase().replace(/[^a-z0-9]+/g, "");
export const normUrl = (s) => text(s).toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/#.*$/, "").replace(/\/+$/, "");

const JOB_PORTAL_NAME_RE = /\b(glassdoor|indeed|naukri|linkedin|foundit|monster|shine\.com|timesjobs|apna|workindia|job listing|job portal)\b/i;
// Job portals block automated link checks, so a failed check there means nothing.
const isJobPortal = (link) => {
  try {
    const host = new URL(link).hostname.replace(/^www\./, "");
    return PRIVATE_JOB_SITES.some((d) => host === d || host.endsWith(`.${d}`) || d.endsWith(`.${host}`));
  } catch {
    return false;
  }
};
const FOREIGN_SPAM_RE = /\b(afghanistan|kenya|lebanon|ghana|nigeria|canada|uganda|zambia|south africa|sudan|ethiopia)\b/i;

// Second key for the same notice reported with different organisation wording
// (e.g. "Karnataka Forest Department" / "Karnataka Forest Department (KFD)").
export const noticeKey = (job) => (job.lastDate && job.vacancies > 1 ? `${job.lastDate}|${job.vacancies}` : "");

export function jobKey(job) {
  const basis = job.lastDate ? `${norm(job.organisation)}|${job.lastDate}` : `${norm(job.organisation)}|${norm(job.posts)}`;
  return crypto.createHash("sha1").update(basis).digest("hex").slice(0, 24);
}

async function withTimeout(promiseFn, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await promiseFn(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i], i);
      }
    })
  );
  return results;
}

// ---------- 1. search (Tavily) ----------

async function tavilySearch(body, apiKey) {
  const response = await withTimeout(
    (signal) =>
      fetch("https://api.tavily.com/search", {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ search_depth: "basic", max_results: RESULTS_PER_SEARCH, include_raw_content: "text", ...body }),
      }),
    TAVILY_TIMEOUT_MS
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = data?.detail?.error || data?.detail || data?.error || "request failed";
    throw new Error(`Tavily ${response.status}: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
  }
  return data.results || [];
}

// Full text of pages a search only previewed. Returns Map(normUrl -> text).
// Failures (site blocks it, page removed) are simply skipped.
async function tavilyExtract(urls, apiKey) {
  const texts = new Map();
  if (!urls.length) return texts;
  try {
    const response = await withTimeout(
      (signal) =>
        fetch("https://api.tavily.com/extract", {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ urls, extract_depth: "basic", format: "text" }),
        }),
      TAVILY_TIMEOUT_MS
    );
    const data = await response.json().catch(() => ({}));
    (data.results || []).forEach((r) => {
      const body = longText(r.raw_content);
      if (r.url && body.length > 200) texts.set(normUrl(r.url), body);
    });
  } catch (error) {
    console.warn("tavily extract failed:", error.message);
  }
  return texts;
}

const EXCLUDED_SOURCES = ["youtube.com", "facebook.com", "instagram.com", "x.com", "twitter.com", "t.me", "telegram.me", "pinterest.com", "quora.com", "tavily.com", "scribd.com"];
const isExcludedSource = (link) => {
  try {
    const host = new URL(link).hostname.replace(/^(www\.|m\.)/, "");
    return EXCLUDED_SOURCES.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return true;
  }
};
const THIN_PAGE_CHARS = 600;
const MAX_EXTRACT_PER_CATEGORY = 10;

// Runs the category's searches (see CATEGORIES) and merges the pages found.
async function findPages(category, today, tavilyKey) {
  const outcomes = await Promise.allSettled(
    category.searches.map((s) =>
      tavilySearch(
        {
          query: s.dated === false ? s.q : `${s.q} ${monthYear(today)}`,
          ...(s.domains ? { include_domains: s.domains } : { exclude_domains: EXCLUDED_SOURCES }),
        },
        tavilyKey
      )
    )
  );
  const failures = outcomes.filter((o) => o.status === "rejected").map((o) => o.reason?.message || String(o.reason));
  if (failures.length === outcomes.length) throw new Error(failures[0]);

  const pages = new Map();
  outcomes
    .filter((o) => o.status === "fulfilled")
    .flatMap((o) => o.value)
    .forEach((r) => {
      const link = url(r.url);
      const body = longText(r.raw_content || r.content || "");
      if (!link || isExcludedSource(link) || body.length < 80 || pages.has(normUrl(link))) return;
      pages.set(normUrl(link), { url: link, title: text(r.title), text: body.slice(0, PAGE_TEXT_LIMIT) });
    });
  const list = [...pages.values()].slice(0, MAX_PAGES_PER_CATEGORY);

  // Fetch the full text of previewed-only pages (skipping job portals, which block it).
  if (category.extract) {
    const thin = list.filter((p) => p.text.length < THIN_PAGE_CHARS && !isJobPortal(p.url)).slice(0, MAX_EXTRACT_PER_CATEGORY);
    const full = await tavilyExtract(thin.map((p) => p.url), tavilyKey);
    thin.forEach((p) => {
      const body = full.get(normUrl(p.url));
      if (body) p.text = body.slice(0, PAGE_TEXT_LIMIT);
    });
  }
  return list;
}

// ---------- 2. extract (Gemini, no tools) ----------

export function buildExtractPrompt(category, today, pages) {
  const pageBlock = pages.map((p, i) => `=== PAGE ${i + 1} ===\nURL: ${p.url}\nTITLE: ${p.title}\n${p.text}`).join("\n\n");
  return `Today is ${today} (India). Below are web pages found by a web search. From these pages ONLY, list the job recruitments in India that are OPEN (last date to apply on or after ${today}) and fit this category:

${category.brief}

Rules:
- Use only information written in the pages below. Never invent a job, number, date or link.
- source_url must be exactly the URL of the page where you read the job.
- apply_link only if an application/official link is written in that page; otherwise "".
- One entry per recruitment notice (group posts from the same notice together). Most relevant first.
- Skip jobs whose last date has passed, or with no clear organisation.
- Private-sector jobs often give no last date: include them if the page shows the employer is currently hiring (posted in the last 30 days or marked active), and leave last_date "".
- A listing page may contain many jobs — list each relevant one separately (with that listing page as source_url).
- On job portals (Naukri, Indeed, foundit, Shine, LinkedIn, apna…) the organisation is the hiring company named in the ad, not the portal.
- org_type: "Government" for government/PSU/defence/police bodies, "Private" for companies and agencies.
- If a detail is not stated, use "" (or 0 for vacancies). Dates as YYYY-MM-DD.
- esm_note: only an ex-servicemen (ESM) relaxation, reservation or preference that the page itself states; otherwise "". Never guess.
- Skip spam or fake-looking postings (e.g. one ad listing many countries, no real employer, "work from home earn" offers).

Return ONLY a JSON array, each item:
{"organisation":"","org_type":"Government or Private","posts":"","location":"state/city or All India","vacancies":0,"qualification":"","age_limit":"","salary":"","last_date":"YYYY-MM-DD","esm_note":"","apply_link":"","source_url":"","summary":"2-3 sentences"}

${pageBlock}`;
}

// Spaces Gemini calls out across the whole run (all categories share it).
let geminiGate = Promise.resolve();
const waitForGeminiSlot = () => {
  const slot = geminiGate;
  geminiGate = slot.then(() => new Promise((resolve) => setTimeout(resolve, GEMINI_MIN_GAP_MS)));
  return slot;
};

async function geminiExtract(prompt, apiKey, attempt = 1) {
  await waitForGeminiSlot();
  const response = await withTimeout(
    (signal) =>
      fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`, {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
        }),
      }),
    GEMINI_TIMEOUT_MS
  );
  const data = await response.json().catch(() => ({}));
  if ((response.status === 429 || response.status === 503) && attempt === 1) {
    const retry = (data?.error?.details || []).find((d) => d.retryDelay)?.retryDelay; // e.g. "17s"
    await new Promise((resolve) => setTimeout(resolve, Math.min(Number.parseFloat(retry) || 20, 40) * 1000));
    return geminiExtract(prompt, apiKey, 2);
  }
  if (!response.ok) throw new Error(`Gemini ${response.status}: ${data?.error?.message || "request failed"}`);
  return parseJsonArray((data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join(""));
}

export function parseJsonArray(raw) {
  const cleaned = String(raw || "").replace(/```(?:json)?/gi, "");
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start === -1 || end <= start) return [];
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x === "object") : [];
  } catch {
    return [];
  }
}

export async function searchCategory(category, today, keys) {
  const pages = await findPages(category, today, keys.tavily);
  const jobs = [];
  for (let i = 0; i < pages.length; i += PAGES_PER_GEMINI_CALL) {
    const group = pages.slice(i, i + PAGES_PER_GEMINI_CALL);
    try {
      jobs.push(...(await geminiExtract(buildExtractPrompt(category, today, group), keys.gemini)));
    } catch (error) {
      if (!jobs.length && i + PAGES_PER_GEMINI_CALL >= pages.length) throw error; // every batch failed
      console.warn(`job extract failed for ${category.key} batch ${i / PAGES_PER_GEMINI_CALL + 1}:`, error.message);
    }
  }
  return { jobs, pages };
}

// ---------- 3. clean up ----------

// Model output -> stored shape. Returns null for entries that are unusable, closed,
// or not traceable to a page the search actually found.
export function cleanJob(item, category, today, pages = null) {
  const lastDate = isDateKey(item.last_date) ? item.last_date : "";
  const job = {
    category: category.key,
    categoryLabel: category.label,
    orgType: ["Government", "Private"].includes(text(item.org_type)) ? text(item.org_type) : category.orgType,
    organisation: text(item.organisation),
    posts: text(item.posts),
    location: text(item.location) || "All India",
    vacancies: Math.max(0, Math.round(Number(String(item.vacancies ?? "").replace(/[^\d.]/g, "")) || 0)),
    qualification: text(item.qualification),
    ageLimit: text(item.age_limit),
    salary: text(item.salary),
    lastDate,
    esmNote: text(item.esm_note),
    applyLink: url(item.apply_link),
    sourceUrl: url(item.source_url),
    summary: longText(item.summary),
  };
  if (!job.organisation || !job.posts) return null;
  if (/^(unspecified|unknown|not specified|confidential|n\/?a|various)\b/i.test(job.organisation)) return null;
  if (JOB_PORTAL_NAME_RE.test(job.organisation)) return null; // the portal, not the employer
  if (FOREIGN_SPAM_RE.test(job.location)) return null; // spam ads list many countries
  if (lastDate && lastDate < today) return null; // already closed

  if (pages) {
    // The source must be one of the pages found; the apply link must be written in it.
    const page = pages.find((p) => normUrl(p.url) === normUrl(job.sourceUrl));
    if (!page) return null;
    job.sourceUrl = page.url;
    job.sourceTitle = page.title;
    if (job.applyLink && normUrl(job.applyLink) !== normUrl(page.url) && !page.text.includes(job.applyLink.replace(/\/+$/, ""))) {
      job.applyLink = "";
    }
    // A job taken from a page that is itself an ex-servicemen job list counts as ESM-relevant.
    if (!job.esmNote && ESM_LIST_PAGE_RE.test(`${page.url} ${page.title}`)) {
      job.esmNote = `Listed under ex-servicemen jobs on ${new URL(page.url).hostname.replace(/^www\./, "")}`;
    }
  } else if (!job.sourceUrl && !job.applyLink) {
    return null;
  }
  // Ex-Servicemen category: the page must state an ESM quota/relaxation/preference, or be an ESM job list.
  if (category.key === "esm" && !job.esmNote) return null;
  return job;
}

// Does the link open? "ok" | "unreachable". Government sites are often slow or
// block bots, so this only flags — it never drops a job.
async function checkLink(link) {
  if (!link || isJobPortal(link)) return "";
  try {
    const response = await withTimeout(
      (signal) => fetch(link, { method: "GET", redirect: "follow", signal, headers: { "User-Agent": "Mozilla/5.0 (compatible; BriskOliveJobCheck/1.0)" } }),
      LINK_TIMEOUT_MS
    );
    response.body?.cancel?.().catch?.(() => {});
    return response.status < 400 ? "ok" : "unreachable";
  } catch {
    return "unreachable";
  }
}

// ---------- the nightly run ----------

// Runs the search and saves new jobs. { dryRun } returns what would be saved.
export async function runJobSearch(db, { dryRun = false, trigger = "cron", now = Date.now() } = {}) {
  const keys = { tavily: process.env.TAVILY_API_KEY, gemini: process.env.GEMINI_API_KEY };
  if (!keys.tavily) throw new Error("Missing TAVILY_API_KEY environment variable.");
  if (!keys.gemini) throw new Error("Missing GEMINI_API_KEY environment variable.");
  const today = istDateKey(now);
  const runRef = db.collection(RUNS_COLLECTION).doc(today);
  const startedAt = new Date(now).toISOString();
  if (!dryRun) await runRef.set({ date: today, startedAt, finishedAt: null, trigger, model: MODEL, status: "running" }, { merge: true });

  // 1–2. Search + extract per category, a couple of categories at a time.
  const outcomes = await mapLimit(CATEGORIES, PARALLEL_CATEGORIES, (c) =>
    searchCategory(c, today, keys).then(
      (value) => ({ status: "fulfilled", value }),
      (reason) => ({ status: "rejected", reason })
    )
  );

  // 3. Clean + de-duplicate within this run.
  const perCategory = {};
  const errors = [];
  const found = new Map();
  const notices = new Set();
  outcomes.forEach((outcome, index) => {
    const category = CATEGORIES[index];
    if (outcome.status === "rejected") {
      errors.push(`${category.label}: ${outcome.reason?.message || outcome.reason}`);
      perCategory[category.key] = { pages: 0, returned: 0, kept: 0, error: true };
      return;
    }
    const { jobs, pages } = outcome.value;
    let kept = 0;
    for (const item of jobs) {
      if (kept >= MAX_JOBS_PER_CATEGORY) break;
      const job = cleanJob(item, category, today, pages);
      if (!job) continue;
      const id = jobKey(job);
      const notice = noticeKey(job);
      if (found.has(id) || (notice && notices.has(notice))) continue;
      found.set(id, job);
      if (notice) notices.add(notice);
      kept += 1;
    }
    perCategory[category.key] = { pages: pages.length, returned: jobs.length, kept };
  });

  // 4. Skip jobs already found on an earlier night (same key).
  const since = istDateKey(now - DEDUPE_LOOKBACK_DAYS * 86400000);
  const existing = await db.collection(REVIEW_COLLECTION).where("fetchDate", ">=", since).select("fetchDate").get();
  const existingIds = new Set(existing.docs.map((d) => d.id));
  const fresh = [];
  const seenAgain = [];
  for (const [id, job] of found) {
    if (existingIds.has(id)) seenAgain.push(id);
    else fresh.push({ id, ...job });
  }

  // 5. Check the links open.
  await mapLimit(fresh, 8, async (job) => {
    job.sourceStatus = await checkLink(job.sourceUrl);
    job.applyStatus = job.applyLink && job.applyLink !== job.sourceUrl ? await checkLink(job.applyLink) : job.sourceStatus;
  });

  const summary = { date: today, model: MODEL, perCategory, errors, found: found.size, new: fresh.length, alreadyFound: seenAgain.length };
  if (dryRun) return { ...summary, dryRun: true, jobs: fresh };

  // 6. Save.
  const fetchedAt = new Date().toISOString();
  for (let i = 0; i < fresh.length; i += 400) {
    const batch = db.batch();
    fresh.slice(i, i + 400).forEach(({ id, ...job }) =>
      batch.set(db.collection(REVIEW_COLLECTION).doc(id), { ...job, status: "pending", fetchDate: today, fetchedAt, lastSeenAt: fetchedAt, timesSeen: 1 })
    );
    await batch.commit();
  }
  for (let i = 0; i < seenAgain.length; i += 400) {
    const batch = db.batch();
    seenAgain.slice(i, i + 400).forEach((id) => batch.update(db.collection(REVIEW_COLLECTION).doc(id), { lastSeenAt: fetchedAt, timesSeen: FieldValue.increment(1) }));
    await batch.commit();
  }
  await runRef.set({ ...summary, finishedAt: new Date().toISOString(), status: errors.length === CATEGORIES.length ? "failed" : "done" }, { merge: true });
  return summary;
}
