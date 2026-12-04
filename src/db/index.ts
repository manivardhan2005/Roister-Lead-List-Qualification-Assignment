import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

let cachedDb: ReturnType<typeof drizzle<typeof schema>> | null = null;
let schemaInitialized = false;

function requireValidDatabaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error("DATABASE_URL environment variable is not set.");
  }
  if (url.includes("YOUR_HOST") || url.includes("YOUR_USER") || url.includes("ep-example")) {
    throw new Error(
      "DATABASE_URL is still using the placeholder value. Replace it in .env.local with your Neon PostgreSQL connection string and restart the server."
    );
  }
  return url;
}

export function getDb() {
  const url = requireValidDatabaseUrl();
  if (!cachedDb) {
    const sql = neon(url);
    cachedDb = drizzle(sql, { schema });
  }
  return cachedDb;
}

export function getRawSql() {
  const url = requireValidDatabaseUrl();
  return neon(url);
}

/**
 * Ensures tables and indexes exist on first run so deployments work cleanly
 * even without a separate manual migration step.
 */
export async function ensureSchema(): Promise<void> {
  if (schemaInitialized) return;
  const sql = getRawSql();

  await sql`
    CREATE TABLE IF NOT EXISTS campaigns (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'uploading',
      resume_step TEXT,
      stop_requested BOOLEAN NOT NULL DEFAULT FALSE,
      csv_filename TEXT,
      icp_filename TEXT,
      icp_text TEXT,
      company_fit_prompt TEXT,
      title_fit_prompt TEXT,
      parse_errors JSONB NOT NULL DEFAULT '[]'::jsonb,
      parse_error_count INTEGER NOT NULL DEFAULT 0,
      total_imported INTEGER NOT NULL DEFAULT 0,
      blank_email_dropped INTEGER NOT NULL DEFAULT 0,
      malformed_email_dropped INTEGER NOT NULL DEFAULT 0,
      duplicate_email_dropped INTEGER NOT NULL DEFAULT 0,
      after_cleaning INTEGER NOT NULL DEFAULT 0,
      total_unique_companies INTEGER NOT NULL DEFAULT 0,
      companies_scored INTEGER NOT NULL DEFAULT 0,
      company_fit_count INTEGER NOT NULL DEFAULT 0,
      company_no_fit_count INTEGER NOT NULL DEFAULT 0,
      total_unique_titles INTEGER NOT NULL DEFAULT 0,
      titles_scored INTEGER NOT NULL DEFAULT 0,
      title_fit_count INTEGER NOT NULL DEFAULT 0,
      title_no_fit_count INTEGER NOT NULL DEFAULT 0,
      personal_email_dropped INTEGER NOT NULL DEFAULT 0,
      domain_mismatch_dropped INTEGER NOT NULL DEFAULT 0,
      final_qualified_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS campaign_companies (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      company_key TEXT NOT NULL,
      company_name TEXT NOT NULL,
      company_website TEXT,
      company_domain TEXT,
      company_industry TEXT,
      company_industry_tags TEXT,
      company_employee_count TEXT,
      company_size TEXT,
      company_location TEXT,
      company_country TEXT,
      company_description TEXT,
      company_products TEXT,
      company_social_handles TEXT,
      lead_count INTEGER NOT NULL DEFAULT 0,
      fit_status TEXT NOT NULL DEFAULT 'pending',
      fit_reason TEXT,
      scored_at TIMESTAMPTZ
    )
  `;

  await sql`CREATE UNIQUE INDEX IF NOT EXISTS campaign_companies_unique_idx ON campaign_companies (campaign_id, company_key)`;
  await sql`CREATE INDEX IF NOT EXISTS campaign_companies_status_idx ON campaign_companies (campaign_id, fit_status)`;

  await sql`
    CREATE TABLE IF NOT EXISTS campaign_titles (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      title_key TEXT NOT NULL,
      title TEXT NOT NULL,
      seniority TEXT,
      department TEXT,
      lead_count INTEGER NOT NULL DEFAULT 0,
      fit_status TEXT NOT NULL DEFAULT 'pending',
      fit_reason TEXT,
      scored_at TIMESTAMPTZ
    )
  `;

  await sql`CREATE UNIQUE INDEX IF NOT EXISTS campaign_titles_unique_idx ON campaign_titles (campaign_id, title_key)`;
  await sql`CREATE INDEX IF NOT EXISTS campaign_titles_status_idx ON campaign_titles (campaign_id, fit_status)`;

  await sql`
    CREATE TABLE IF NOT EXISTS leads (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      row_number INTEGER NOT NULL,
      raw_first_name TEXT,
      raw_last_name TEXT,
      full_name TEXT,
      cleaned_first_name TEXT,
      cleaned_last_name TEXT,
      title TEXT,
      title_key TEXT,
      seniority TEXT,
      department TEXT,
      email TEXT,
      normalized_email TEXT,
      raw_company_name TEXT,
      cleaned_company_name TEXT,
      company_key TEXT,
      company_website TEXT,
      company_domain TEXT,
      company_social_handles TEXT,
      company_employee_count TEXT,
      company_industry TEXT,
      company_location TEXT,
      company_country TEXT,
      linkedin TEXT,
      preprocess_status TEXT NOT NULL DEFAULT 'pending',
      company_fit TEXT,
      company_fit_reason TEXT,
      title_fit TEXT,
      title_fit_reason TEXT,
      post_check_status TEXT,
      final_status TEXT NOT NULL DEFAULT 'pending'
    )
  `;

  await sql`CREATE INDEX IF NOT EXISTS leads_campaign_row_idx ON leads (campaign_id, row_number)`;
  await sql`CREATE INDEX IF NOT EXISTS leads_campaign_final_status_idx ON leads (campaign_id, final_status)`;
  await sql`CREATE INDEX IF NOT EXISTS leads_campaign_company_fit_idx ON leads (campaign_id, company_fit)`;
  await sql`CREATE INDEX IF NOT EXISTS leads_campaign_title_fit_idx ON leads (campaign_id, title_fit)`;
  await sql`CREATE INDEX IF NOT EXISTS leads_campaign_company_key_idx ON leads (campaign_id, company_key)`;
  await sql`CREATE INDEX IF NOT EXISTS leads_campaign_title_key_idx ON leads (campaign_id, title_key)`;
  await sql`CREATE INDEX IF NOT EXISTS leads_campaign_email_idx ON leads (campaign_id, normalized_email)`;

  await sql`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  schemaInitialized = true;
}
