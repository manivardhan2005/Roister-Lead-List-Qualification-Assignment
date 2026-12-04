import {
  cleanCompanyName,
  cleanFirstName,
  cleanLastName,
  extractDomainInfo,
  normalizeCompanyKey,
  normalizeEmail,
  normalizeTitleKey,
} from "./cleaning";

export interface NormalizedLeadInput {
  rowNumber: number;
  rawFirstName: string;
  rawLastName: string;
  fullName: string;
  cleanedFirstName: string;
  cleanedLastName: string;
  title: string;
  titleKey: string;
  seniority: string;
  department: string;
  email: string;
  normalizedEmail: string;
  rawCompanyName: string;
  cleanedCompanyName: string;
  companyKey: string;
  companyWebsite: string;
  companyDomain: string;
  companySocialHandles: string;
  companyEmployeeCount: string;
  companySize: string;
  companyIndustry: string;
  companyIndustryTags: string;
  companyLocation: string;
  companyCountry: string;
  companyDescription: string;
  companyProducts: string;
  linkedin: string;
}

function getField(row: Record<string, string>, keys: string[]): string {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null) {
      return String(row[key]).trim();
    }
  }
  // Case-insensitive + BOM-safe fallback
  const lowerMap = new Map<string, string>();
  for (const [k, v] of Object.entries(row)) {
    lowerMap.set(k.replace(/^\uFEFF/, "").trim().toLowerCase(), String(v ?? "").trim());
  }
  for (const key of keys) {
    const val = lowerMap.get(key.toLowerCase());
    if (val !== undefined) return val;
  }
  return "";
}

export function mapCsvRowToLead(
  rawRow: Record<string, string>,
  rowNumber: number
): NormalizedLeadInput {
  const rawFirstName = getField(rawRow, ["First Name", "first_name", "firstName"]);
  const rawLastName = getField(rawRow, ["Last Name", "last_name", "lastName"]);
  const fullNameRaw = getField(rawRow, ["Full Name", "full_name", "fullName", "Name"]);
  const title = getField(rawRow, ["Title", "Job Title", "title", "job_title"]);
  const email = getField(rawRow, ["Email", "Email Address", "email", "email_address"]);
  const rawCompanyName =
    getField(rawRow, ["Company Name", "Company", "Organization", "company_name", "company"]) ||
    getField(rawRow, ["Company Name for Emails"]);
  const companyWebsite = getField(rawRow, [
    "Company Website",
    "Website",
    "Domain",
    "Company Domain",
    "company_website",
    "website",
  ]);
  const companyEmployeeCount = getField(rawRow, [
    "Company Employee Count",
    "Employee Count",
    "Headcount",
    "company_employee_count",
  ]);
  const companySize = getField(rawRow, ["Company Size", "company_size"]);
  const companyIndustry = getField(rawRow, ["Company Industry", "Industry", "company_industry"]);
  const companyIndustryTags = getField(rawRow, ["Company Industry Tags", "Industry Tags"]);
  const companyLocation = getField(rawRow, ["Company Location", "Location", "company_location"]);
  const companyCountry = getField(rawRow, ["Company Country", "Country", "company_country"]);
  const companyDescription = getField(rawRow, [
    "Company Description",
    "Company SEO Description",
    "Description",
  ]);
  const companyProducts = getField(rawRow, ["Company Product and Services", "Products"]);
  const seniority = getField(rawRow, ["Seniority", "seniority"]);
  const department = getField(rawRow, ["Department", "department"]);
  const linkedin = getField(rawRow, ["LinkedIn", "linkedin", "Person Linkedin Url"]);

  const socialParts = [
    getField(rawRow, ["Company LinkedIn"]),
    getField(rawRow, ["Company X (Twitter)"]),
    getField(rawRow, ["Company Facebook"]),
  ].filter(Boolean);

  const cleanedFirstName = cleanFirstName(rawFirstName);
  const cleanedLastName = cleanLastName(rawLastName);
  const cleanedCompanyName = cleanCompanyName(rawCompanyName);
  const domainInfo = extractDomainInfo(companyWebsite);

  return {
    rowNumber,
    rawFirstName,
    rawLastName,
    fullName: fullNameRaw || [rawFirstName, rawLastName].filter(Boolean).join(" "),
    cleanedFirstName,
    cleanedLastName,
    title,
    titleKey: normalizeTitleKey(title),
    seniority,
    department,
    email,
    normalizedEmail: normalizeEmail(email),
    rawCompanyName,
    cleanedCompanyName,
    companyKey: normalizeCompanyKey(rawCompanyName, companyWebsite),
    companyWebsite,
    companyDomain: domainInfo.rootDomain,
    companySocialHandles: socialParts.join(" "),
    companyEmployeeCount,
    companySize,
    companyIndustry,
    companyIndustryTags,
    companyLocation,
    companyCountry,
    companyDescription,
    companyProducts,
    linkedin,
  };
}
