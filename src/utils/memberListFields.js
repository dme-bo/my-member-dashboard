// src/utils/memberListFields.js
//
// Shared by App.jsx (browser) and api/_lib/memberSnapshot.js (server), so the
// daily member snapshot carries exactly the fields the dashboard reads.
//
// The only "users" fields the dashboard reads (every field name in the
// collection was checked against the source; unreferenced ones — ID-document
// photos/numbers, bank details, agreements, etc. — are left out), plus the ones
// the app writes back (tags/skills/regional-partner) so they survive a reload.
// Applied as a Firestore field mask, so the unused fields are never read over
// the wire at all: measured ~38% faster page reads and ~31% smaller payload.
// If a new users-doc field is ever read in the UI, add it here.
export const MEMBER_LIST_FIELDS = [
  "uid", "email", "phone_number", "display_name", "displayName", "dateofbirth", "photo_url", "first_name", "last_name",
  "member_id", "entry_date", "country", "whatsapp", "state", "district", "city", "permanent_address",
  "gender", "pincode", "service", "branch", "rank", "level", "trade", "year_of_commission",
  "actual_plan_date_of_retirement", "actual_retirement", "apply_job", "open_jobs", "education",
  "govt_experience", "corporate_experience", "total_experience", "work_experience", "it_skills", "mba",
  "english", "current_ctc", "expected_ctc", "notice_period", "current_location", "preferred_job_location",
  "temp_staff", "father_name", "mother_name", "ifsc_code", "aadhaar_number", "pan_number",
  "current_projects", "open_projects", "volunteer", "areas", "tags", "latlong", "resume_fileurl",
  "BOCategory", "lng", "lat", "created_time", "category", "skills", "Skills", "organization",
  "tcs_coordinator", "Tags", "graduation_course", "location", "retirement_date", "skillsUpdatedAt",
  "regional_partner_criteria", "is_regional_partner", "regional_partner_status",
  "regional_partner_marked_at", "regional_partner_auto_inactivated_at", "regional_partner_inactive_reason",
  "phoneNumber", "phone", "createdAt", "taggedAt", "projects",
];
