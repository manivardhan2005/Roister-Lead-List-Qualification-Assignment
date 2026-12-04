export const PERSONAL_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "ymail.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "protonmail.com",
  "proton.me",
]);

const LINK_AGGREGATOR_HOSTS = new Set([
  "linktr.ee",
  "linkedin.com",
  "facebook.com",
  "instagram.com",
  "x.com",
  "twitter.com",
  "youtube.com",
  "bit.ly",
]);

const MULTI_PART_TLDS = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.nz",
  "co.in",
  "co.za",
  "com.br",
  "com.mx",
  "co.jp",
  "com.sg",
  "com.hk",
  "co.il",
]);

const FIRST_NAME_PREFIX_RE = /^(?:professor|prof|miss|mrs|mr|ms|dr|sir)\.?(?=\s|$)/i;

// Keep Unicode letters, marks, numbers, spaces, hyphens, apostrophes
const DISALLOWED_NAME_CHARS_RE = /[^\p{L}\p{M}\p{N}\s'\-’]/gu;

const COMPANY_SUFFIX_RE =
  /(?:,?\s+(?:pvt\.?\s*ltd\.?|pte\.?\s*ltd\.?|co\.?,?\s*ltd\.?|pty\.?\s*ltd\.?|l\.?l\.?c\.?|l\.?l\.?p\.?|l\.?p\.?|ltd\.?|limited|inc\.?|incorporated|corp\.?|corporation|co\.?|gmbh|s\.?a\.?s?\.?|b\.?v\.?|n\.?v\.?|p\.?l\.?c\.?|s\.?r\.?l\.?|k\.?k\.?|ag|ab|oy))\s*[.,]*$/i;

export function normalizeEmail(email: string | null | undefined): string {
  return (email ?? "").trim().toLowerCase();
}

export function isBlankEmail(email: string | null | undefined): boolean {
  return normalizeEmail(email) === "";
}

export function isValidEmail(email: string | null | undefined): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized || normalized.length > 320) return false;
  const parts = normalized.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || !domain) return false;
  if (/\s/.test(local) || /\s/.test(domain)) return false;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  if (domain.startsWith(".") || domain.endsWith(".") || domain.includes("..")) return false;
  const domainLabels = domain.split(".");
  if (domainLabels.length < 2) return false;
  const tld = domainLabels[domainLabels.length - 1];
  if (tld.length < 2 || !/^[a-z0-9-]+$/i.test(tld)) return false;
  return domainLabels.every((label) => /^[a-z0-9-]+$/i.test(label) && !label.startsWith("-") && !label.endsWith("-"));
}

export function extractDomainInfo(urlOrDomain: string | null | undefined): {
  host: string;
  rootDomain: string;
  sld: string;
  pathSlug: string;
} {
  const raw = (urlOrDomain ?? "").trim();
  if (!raw) return { host: "", rootDomain: "", sld: "", pathSlug: "" };

  let host = "";
  let pathSlug = "";
  try {
    const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const firstSeg = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
    pathSlug = firstSeg.toLowerCase().replace(/[^a-z0-9]/g, "");
  } catch {
    host = raw
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0]
      .split("?")[0];
  }

  if (!host) return { host: "", rootDomain: "", sld: "", pathSlug };
  const parts = host.split(".").filter(Boolean);
  if (parts.length < 2) {
    return { host, rootDomain: host, sld: parts[0] ?? "", pathSlug };
  }

  const lastTwo = parts.slice(-2).join(".");
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    const rootDomain = parts.slice(-3).join(".");
    const sld = parts[parts.length - 3];
    return { host, rootDomain, sld, pathSlug };
  }

  const rootDomain = lastTwo;
  const sld = parts[parts.length - 2];
  return { host, rootDomain, sld, pathSlug };
}

export function isPersonalEmailDrop(
  email: string,
  companyWebsite?: string | null,
  companyName?: string | null
): boolean {
  const normalized = normalizeEmail(email);
  const emailDomain = normalized.split("@")[1] ?? "";
  if (!PERSONAL_EMAIL_DOMAINS.has(emailDomain)) return false;

  // Exception: company domain is the same as the email provider
  const { rootDomain, sld } = extractDomainInfo(companyWebsite);
  if (rootDomain && rootDomain === emailDomain) {
    return false;
  }

  const emailSld = emailDomain.split(".")[0];
  const cleanedSlug = cleanCompanyName(companyName ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  if (!rootDomain && cleanedSlug && cleanedSlug === emailSld) {
    return false;
  }
  if (sld && sld === emailSld && PERSONAL_EMAIL_DOMAINS.has(rootDomain)) {
    return false;
  }

  return true;
}

function extractSocialHandleSlugs(socialHandles: string): string[] {
  const slugs: string[] = [];
  for (const token of socialHandles.split(/\s+/).filter(Boolean)) {
    const info = extractDomainInfo(token);
    if (info.pathSlug) {
      slugs.push(info.pathSlug);
    }
    // For LinkedIn company URLs like /company/terasky-ltd., check the second segment
    try {
      const parsed = new URL(/^https?:\/\//i.test(token) ? token : `https://${token}`);
      const parts = parsed.pathname.split("/").filter(Boolean);
      for (const part of parts) {
        const cleaned = part.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (cleaned.length >= 4 && cleaned !== "company" && cleaned !== "in") {
          slugs.push(cleaned);
        }
      }
    } catch {
      // Ignore malformed social URL tokens
    }
  }
  return slugs;
}

const DOMAIN_ORG_SUFFIXES = ["inc", "llc", "corp", "ltd", "co", "hq", "usa", "group"];

/**
 * Checks whether the email domain belongs to the company, allowing
 * subdomains, different TLDs for the same company, exact brand/social slugs,
 * and strict multi-word prefix variations while dropping unrelated domains.
 */
export function isEmailDomainMatch(
  email: string,
  companyWebsite?: string | null,
  companyName?: string | null,
  companySocialHandles?: string | null
): boolean {
  const normalized = normalizeEmail(email);
  const emailDomain = normalized.split("@")[1] ?? "";
  if (!emailDomain) return false;

  const emailInfo = extractDomainInfo(emailDomain);
  const siteInfo = extractDomainInfo(companyWebsite);

  // If no website is provided, we cannot prove a website mismatch
  if (!siteInfo.host) {
    return true;
  }

  // 1. Exact host or root domain match
  if (emailInfo.host === siteInfo.host || emailInfo.rootDomain === siteInfo.rootDomain) {
    return true;
  }

  // 2. Subdomain match (e.g. mail.acme.com vs acme.com or go.adapttechnology.com)
  if (
    emailInfo.host.endsWith(`.${siteInfo.rootDomain}`) ||
    siteInfo.host.endsWith(`.${emailInfo.rootDomain}`)
  ) {
    return true;
  }

  // 3. Same SLD with different TLD (e.g. pat@acme.io vs acme.com, fset.ca vs fset.inc)
  if (emailInfo.sld && siteInfo.sld && emailInfo.sld === siteInfo.sld) {
    return true;
  }

  // 4. Legal suffix variant on same SLD (e.g. acmeinc.com vs acme.com)
  for (const suffix of DOMAIN_ORG_SUFFIXES) {
    if (
      emailInfo.sld === `${siteInfo.sld}${suffix}` ||
      siteInfo.sld === `${emailInfo.sld}${suffix}`
    ) {
      return true;
    }
  }

  // 5. Strict SLD prefix variation only when shorter SLD covers >= 60% of longer SLD (min 6 chars)
  if (emailInfo.sld.length >= 6 && siteInfo.sld.length >= 6) {
    const shorter = emailInfo.sld.length <= siteInfo.sld.length ? emailInfo.sld : siteInfo.sld;
    const longer = emailInfo.sld.length <= siteInfo.sld.length ? siteInfo.sld : emailInfo.sld;
    if (longer.startsWith(shorter) && shorter.length / longer.length >= 0.6) {
      return true;
    }
  }

  // 6. Link aggregator websites (e.g. https://linktr.ee/filtec with howiszak@filtec.com)
  if (LINK_AGGREGATOR_HOSTS.has(siteInfo.rootDomain) && siteInfo.pathSlug) {
    if (siteInfo.pathSlug === emailInfo.sld) {
      return true;
    }
  }

  // 7. Strict company name slug / multi-word prefix / exact abbreviation match
  if (companyName) {
    const cleaned = cleanCompanyName(companyName);
    const words = cleaned
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    const fullSlug = words.join("");
    const acronym = words.map((w) => w[0]).join("");

    if (fullSlug && emailInfo.sld.length >= 3) {
      if (fullSlug === emailInfo.sld) {
        return true;
      }

      // Multi-word prefix (at least 2 words, e.g. johnsbrothers from Johns Brothers Security)
      if (words.length >= 2) {
        for (let k = 2; k <= words.length; k++) {
          const prefixSlug = words.slice(0, k).join("");
          if (prefixSlug.length >= 6 && emailInfo.sld === prefixSlug) {
            return true;
          }
        }

        const firstPlusInitials =
          words[0] +
          words
            .slice(1)
            .map((w) => w[0])
            .join("");
        const initialsPlusLast =
          words
            .slice(0, -1)
            .map((w) => w[0])
            .join("") + words[words.length - 1];
        if (
          (firstPlusInitials.length >= 5 && emailInfo.sld === firstPlusInitials) ||
          (initialsPlusLast.length >= 5 && emailInfo.sld === initialsPlusLast)
        ) {
          return true;
        }
      }

      if (acronym.length >= 3 && emailInfo.sld === acronym) {
        return true;
      }
    }

    // Exact parenthetical acronym match (e.g. (FILTEC) or >= 3 chars)
    const parenMatch = companyName.match(/\(([^)]+)\)/);
    if (parenMatch) {
      const parenSlug = parenMatch[1].toLowerCase().replace(/[^a-z0-9]/g, "");
      if (parenSlug.length >= 3 && emailInfo.sld === parenSlug) {
        return true;
      }
    }
  }

  // 8. Exact social handle slug match (e.g. https://x.com/AdaptTechTeam with steve@adapttechteam.com)
  if (companySocialHandles) {
    const handleSlugs = extractSocialHandleSlugs(companySocialHandles);
    if (handleSlugs.includes(emailInfo.sld)) {
      return true;
    }
  }

  return false;
}

export function cleanFirstName(raw: string | null | undefined): string {
  const input = (raw ?? "").trim();
  if (!input) return "";

  let current = input;
  let stripped = false;

  // Strip symbols & emojis first (in case emoji precedes prefix)
  const withoutSymbols = current.replace(DISALLOWED_NAME_CHARS_RE, " ").replace(/\s+/g, " ").trim();
  if (withoutSymbols !== current.replace(/\s+/g, " ").trim()) {
    stripped = true;
  }
  current = withoutSymbols;

  // Iteratively strip prefixes like Dr, Dr., Prof, Professor, Mr, Mrs, Ms, Miss, Sir
  while (true) {
    const match = current.match(FIRST_NAME_PREFIX_RE);
    if (!match) break;
    current = current.slice(match[0].length).replace(/^[\s.,-]+/, "").trim();
    stripped = true;
  }

  const words = current.split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  if (stripped && words.length > 1) {
    return words[0];
  }
  return words.join(" ");
}

export function cleanLastName(raw: string | null | undefined): string {
  const input = (raw ?? "").trim();
  if (!input) return "";
  return input.replace(DISALLOWED_NAME_CHARS_RE, " ").replace(/\s+/g, " ").trim();
}

export function cleanCompanyName(raw: string | null | undefined): string {
  let current = (raw ?? "").trim();
  if (!current) return "";

  // Remove emojis and stray symbol characters while preserving common business punctuation
  current = current.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").trim();

  // Special case: "TFWW, Inc (TForce Worldwide)" -> "TForce Worldwide"
  const acronymExpandedMatch = current.match(
    /^([A-Z0-9&.]{2,8})\s*,?\s*(?:inc\.?|llc|ltd\.?|corp\.?|co\.?|llp)\s*\(([^)]{3,})\)$/i
  );
  if (acronymExpandedMatch) {
    current = acronymExpandedMatch[2].trim();
  }

  // Strip trailing headlines separated by " - ", " — ", " – ", or " | "
  current = current.replace(/\s+(?:-|—|–|\|)\s+.+$/, "").trim();

  // Strip parenthetical acronyms or status notes at the end when main name exists
  // e.g. "Pharmacy Healthcare Solutions, LLC (PHSL)" -> "Pharmacy Healthcare Solutions, LLC"
  // e.g. "Quarry (now Marketbridge)" -> "Quarry"
  const trailingParenMatch = current.match(/^(.+?)\s+\(([^)]+)\)$/);
  if (trailingParenMatch && trailingParenMatch[1].trim().length >= 3) {
    current = trailingParenMatch[1].trim();
  }

  // Iteratively strip legal entity suffixes
  let prev = "";
  while (current !== prev) {
    prev = current;
    current = current.replace(COMPANY_SUFFIX_RE, "").trim();
  }

  return current.replace(/[,.\s]+$/, "").replace(/\s+/g, " ").trim();
}

export function normalizeCompanyKey(
  companyName: string | null | undefined,
  companyWebsite: string | null | undefined
): string {
  const { rootDomain } = extractDomainInfo(companyWebsite);
  const cleanedName = cleanCompanyName(companyName).toLowerCase().replace(/[^a-z0-9]+/g, "-");
  if (rootDomain && !LINK_AGGREGATOR_HOSTS.has(rootDomain)) {
    return `${rootDomain}::${cleanedName || "unknown"}`;
  }
  return `name::${cleanedName || (companyName ?? "unknown").toLowerCase().trim()}`;
}

export function normalizeTitleKey(title: string | null | undefined): string {
  return (title ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}
