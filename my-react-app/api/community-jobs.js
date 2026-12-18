import parsePhotos from "./_lib/handlers/parse-community-job-photos.js";
import fetchJobs from "./_lib/handlers/fetch-community-jobs.js";

// One serverless function for the Community Jobs endpoints — Vercel Hobby allows
// at most 12 functions per deployment. vercel.json rewrites the public URLs here:
//   /api/parse-community-job-photos -> ?action=parse-community-job-photos  (read a job ad from photos)
//   /api/fetch-community-jobs       -> ?action=fetch-community-jobs        (nightly AI job search, cron)
const ACTIONS = {
  "parse-community-job-photos": parsePhotos,
  "fetch-community-jobs": fetchJobs,
};

export default function handler(req, res) {
  const action = ACTIONS[String(req.query?.action || "")];
  if (!action) return res.status(404).json({ error: "Unknown community jobs action." });
  return action(req, res);
}
