import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

export type CampaignStatus =
  | "uploading"
  | "queued"
  | "preprocessing"
  | "generating_prompts"
  | "company_fit"
  | "title_fit"
  | "post_checks"
  | "paused"
  | "completed"
  | "failed";

export type ResumeStep =
  | "preprocessing"
  | "generating_prompts"
  | "company_fit"
  | "title_fit"
  | "post_checks";

export type ParseErrorItem = {
  row: number;
  message: string;
  rawPreview?: string;
};

export const campaigns = pgTable("campaigns", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  status: text("status").$type<CampaignStatus>().notNull().default("uploading"),
  resumeStep: text("resume_step").$type<ResumeStep>(),
  stopRequested: boolean("stop_requested").notNull().default(false),

  csvFilename: text("csv_filename"),
  icpFilename: text("icp_filename"),
  icpText: text("icp_text"),
  companyFitPrompt: text("company_fit_prompt"),
  titleFitPrompt: text("title_fit_prompt"),

  parseErrors: jsonb("parse_errors").$type<ParseErrorItem[]>().notNull().default([]),
  parseErrorCount: integer("parse_error_count").notNull().default(0),

  totalImported: integer("total_imported").notNull().default(0),
  blankEmailDropped: integer("blank_email_dropped").notNull().default(0),
  malformedEmailDropped: integer("malformed_email_dropped").notNull().default(0),
  duplicateEmailDropped: integer("duplicate_email_dropped").notNull().default(0),
  afterCleaning: integer("after_cleaning").notNull().default(0),

  totalUniqueCompanies: integer("total_unique_companies").notNull().default(0),
  companiesScored: integer("companies_scored").notNull().default(0),
  companyFitCount: integer("company_fit_count").notNull().default(0),
  companyNoFitCount: integer("company_no_fit_count").notNull().default(0),

  totalUniqueTitles: integer("total_unique_titles").notNull().default(0),
  titlesScored: integer("titles_scored").notNull().default(0),
  titleFitCount: integer("title_fit_count").notNull().default(0),
  titleNoFitCount: integer("title_no_fit_count").notNull().default(0),

  personalEmailDropped: integer("personal_email_dropped").notNull().default(0),
  domainMismatchDropped: integer("domain_mismatch_dropped").notNull().default(0),
  finalQualifiedCount: integer("final_qualified_count").notNull().default(0),

  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const campaignCompanies = pgTable(
  "campaign_companies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    companyKey: text("company_key").notNull(),
    companyName: text("company_name").notNull(),
    companyWebsite: text("company_website"),
    companyDomain: text("company_domain"),
    companyIndustry: text("company_industry"),
    companyIndustryTags: text("company_industry_tags"),
    companyEmployeeCount: text("company_employee_count"),
    companySize: text("company_size"),
    companyLocation: text("company_location"),
    companyCountry: text("company_country"),
    companyDescription: text("company_description"),
    companyProducts: text("company_products"),
    companySocialHandles: text("company_social_handles"),
    leadCount: integer("lead_count").notNull().default(0),
    fitStatus: text("fit_status")
      .$type<"pending" | "fit" | "no_fit" | "error">()
      .notNull()
      .default("pending"),
    fitReason: text("fit_reason"),
    scoredAt: timestamp("scored_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("campaign_companies_unique_idx").on(table.campaignId, table.companyKey),
    index("campaign_companies_status_idx").on(table.campaignId, table.fitStatus),
  ]
);

export const campaignTitles = pgTable(
  "campaign_titles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    titleKey: text("title_key").notNull(),
    title: text("title").notNull(),
    seniority: text("seniority"),
    department: text("department"),
    leadCount: integer("lead_count").notNull().default(0),
    fitStatus: text("fit_status")
      .$type<"pending" | "fit" | "no_fit" | "error">()
      .notNull()
      .default("pending"),
    fitReason: text("fit_reason"),
    scoredAt: timestamp("scored_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("campaign_titles_unique_idx").on(table.campaignId, table.titleKey),
    index("campaign_titles_status_idx").on(table.campaignId, table.fitStatus),
  ]
);

export type LeadFinalStatus =
  | "pending"
  | "preprocessing_passed"
  | "dropped_blank_email"
  | "dropped_malformed_email"
  | "dropped_duplicate_email"
  | "company_no_fit"
  | "title_no_fit"
  | "dropped_personal_email"
  | "dropped_domain_mismatch"
  | "qualified";

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),

    rawFirstName: text("raw_first_name"),
    rawLastName: text("raw_last_name"),
    fullName: text("full_name"),
    cleanedFirstName: text("cleaned_first_name"),
    cleanedLastName: text("cleaned_last_name"),

    title: text("title"),
    titleKey: text("title_key"),
    seniority: text("seniority"),
    department: text("department"),

    email: text("email"),
    normalizedEmail: text("normalized_email"),

    rawCompanyName: text("raw_company_name"),
    cleanedCompanyName: text("cleaned_company_name"),
    companyKey: text("company_key"),
    companyWebsite: text("company_website"),
    companyDomain: text("company_domain"),
    companySocialHandles: text("company_social_handles"),
    companyEmployeeCount: text("company_employee_count"),
    companyIndustry: text("company_industry"),
    companyLocation: text("company_location"),
    companyCountry: text("company_country"),
    linkedin: text("linkedin"),

    preprocessStatus: text("preprocess_status")
      .$type<"pending" | "passed" | "blank_email" | "malformed_email" | "duplicate_email">()
      .notNull()
      .default("pending"),
    companyFit: text("company_fit").$type<"fit" | "no_fit">(),
    companyFitReason: text("company_fit_reason"),
    titleFit: text("title_fit").$type<"fit" | "no_fit">(),
    titleFitReason: text("title_fit_reason"),
    postCheckStatus: text("post_check_status").$type<
      "passed" | "personal_email" | "domain_mismatch"
    >(),
    finalStatus: text("final_status").$type<LeadFinalStatus>().notNull().default("pending"),
  },
  (table) => [
    index("leads_campaign_row_idx").on(table.campaignId, table.rowNumber),
    index("leads_campaign_final_status_idx").on(table.campaignId, table.finalStatus),
    index("leads_campaign_company_fit_idx").on(table.campaignId, table.companyFit),
    index("leads_campaign_title_fit_idx").on(table.campaignId, table.titleFit),
    index("leads_campaign_company_key_idx").on(table.campaignId, table.companyKey),
    index("leads_campaign_title_key_idx").on(table.campaignId, table.titleKey),
    index("leads_campaign_email_idx").on(table.campaignId, table.normalizedEmail),
  ]
);

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
