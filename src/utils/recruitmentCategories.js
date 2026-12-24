// Industry for each recruitment client and function for each recruitment
// profile, for the "Recruitment Industry" / "Recruitment Function" filters.
//
// The recruitment tracker sends only names, and most of its records aren't
// linked to a job posting, so these lists supply the category. Labels follow
// job_industry / job_function in jobsmaster where one fits. To correct or add
// an entry, edit the lists below (capital letters don't matter). A name that
// isn't listed shows under "Not classified" in the filter.
export const NOT_CLASSIFIED = "Not classified";

const CLIENTS_BY_INDUSTRY = {
  "Agriculture and Allied Industries, including Forestry and Fishing": ["Kapila Group"],
  Aviation: ["GMR Group"],
  "Construction Services": ["Larsen and Toubro (L&T)"],
  "Consumer Durables": ["Milton Home Appliance"],
  "Defense Manufacturing and Services": ["Inverbras", "Israel Aerospace Industries"],
  "Education and Training Services": ["Athena Education", "Nettur Technical Training Foundation"],
  "Electricity, Gas, Water and Waste Management": ["Innow India", "SPRM Energy Infrastructure Private Limited"],
  "Electronics System Design and Manufacturing": [
    "Anusha Technovision", "IAC Electricals Pvt. Ltd.", "Mittal Electronics", "Sujata", "Sujata, BO", "Taelman Industries",
  ],
  "Engineering and Capital Goods": ["Line O Matic Graphic Industries", "Walchandnagar"],
  "FMCG (Fast Moving Consumer Goods)": ["KRBL India", "Sahu Group"],
  Healthcare: ["ReGrow Clinic"],
  "IT and BPM": ["Coforge"],
  "ITES (IT Enabled Services)": ["JRS Global"],
  Manufacturing: [
    "Abhilasha Commercial Pvt. Ltd.", "Kisaan Die Tech Private Limited", "Passary Minerals Limited", "Sharda Containers", "Spark Engineering",
  ],
  Packaging: ["Holostik", "Progressive Fibre Containerz Pvt Ltd", "Sai Packaging"],
  "Retail and E-commerce": ["Flipkart"],
  "Services (Recruitment, Accounting, HR outsourcing etc)": ["Brisk Olive"],
  "Transport and Warehousing": ["Ekta Enterprises", "Sugam Group"],
};

const PROFILES_BY_FUNCTION = {
  Accounting: ["Account Executive", "Canadian Accounts Executive"],
  Administration: [
    "Admin", "Admin Assistant", "Admin Manager", "Admin Manager_Sharda Container", "Administrative Executive",
    "Administrator Role in Sharda Containers (Vishwas Khari)", "EA", "Executive Assistant", "Executive Assistant Intern",
    "Global Admin Head", "Office Coordinator", "Supervisor Admin",
  ],
  "Business Development": ["Business Development", "Tender Manager"],
  Engineering: [
    "Design Engineer", "Electrical Design Intern", "Electronic Engineer Intern", "Engineer",
    "Engineer - Operations, Production & Quality", "Engineering Manager", "MEP Head", "Quality Engineer",
    "VoIP & Telephony Support Engineer",
  ],
  "Facilities Management": ["Facility Head", "Facility Manager Role in Kisaan Die Tech", "Security Facility Manager"],
  Finance: ["CFO"],
  HR: [
    "CHRO", "Factory - HR Manager", "Factory HR Manager", "Group CHRO", "HR Executive", "HR Manager",
    "Recruitment Executive", "TA Assistant Manager", "Temp Staff Executive",
  ],
  Logistics: [
    "Amazon Transportation - Candidate Hiring Mandate (FY 2021-22)", "Inventory Manager",
    "Store Incharge Role in M J Global", "Warehouse Manager", "Warehouse Supervisor",
  ],
  Management: ["CEO", "DGM", "Senior Manager"],
  "Manufacturing Ops": ["Factory Head", "Plant Head/Factory Head", "Production AM", "Production Head", "Welder"],
  Marketing: ["Digital Marketing Executive", "Digital Marketing Intern"],
  Operations: ["MIS Executive", "Operation Intern", "Procurement Executive", "Senior Manager - Operations", "TCS Executive"],
  Others: ["COPA Trainer", "Interior Designer"],
  Sales: [
    "Flipkart & JioMart Account Manager", "Inside Sales", "Residential Sales Manager", "Sales Coordinator", "Sales Head",
    "Sales/Business Development Executive", "Telecaller", "Territory Development Officer",
  ],
  Security: ["Security Supervisor", "Vice President- Vigilance and Audit", "Vigilance Head & Audit"],
};

const nameKey = (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();

const invert = (namesByCategory) =>
  new Map(Object.entries(namesByCategory).flatMap(([category, names]) => names.map((name) => [nameKey(name), category])));

const industryByClient = invert(CLIENTS_BY_INDUSTRY);
const functionByProfile = invert(PROFILES_BY_FUNCTION);

export const industryForClient = (clientName) => industryByClient.get(nameKey(clientName)) || NOT_CLASSIFIED;
export const functionForProfile = (profileName) => functionByProfile.get(nameKey(profileName)) || NOT_CLASSIFIED;
