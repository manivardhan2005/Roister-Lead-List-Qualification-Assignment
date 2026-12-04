import { NextResponse } from "next/server";
import { ensureSchema, getRawSql } from "@/db";
import type { ParseErrorItem } from "@/db/schema";
import { isBlankEmail, isValidEmail } from "@/lib/cleaning";
import type { NormalizedLeadInput } from "@/lib/csv-mapper";

export const runtime = "nodejs";

interface BatchPayload {
  leads?: NormalizedLeadInput[];
  parseErrors?: ParseErrorItem[];
  finalizeUpload?: boolean;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await ensureSchema();
    const { id: campaignId } = await context.params;
    const body = (await req.json()) as BatchPayload;
    const rows = Array.isArray(body.leads) ? body.leads : [];
    const parseErrors = Array.isArray(body.parseErrors) ? body.parseErrors : [];
    const sql = getRawSql();

    if (rows.length > 0) {
      const rowNumbers: number[] = [];
      const rawFirstNames: string[] = [];
      const rawLastNames: string[] = [];
      const fullNames: string[] = [];
      const cleanedFirstNames: string[] = [];
      const cleanedLastNames: string[] = [];
      const titles: string[] = [];
      const titleKeys: string[] = [];
      const seniorities: string[] = [];
      const departments: string[] = [];
      const emails: string[] = [];
      const normalizedEmails: string[] = [];
      const rawCompanyNames: string[] = [];
      const cleanedCompanyNames: string[] = [];
      const companyKeys: string[] = [];
      const companyWebsites: string[] = [];
      const companyDomains: string[] = [];
      const companySocialHandles: string[] = [];
      const companyEmployeeCounts: string[] = [];
      const companyIndustries: string[] = [];
      const companyLocations: string[] = [];
      const companyCountries: string[] = [];
      const linkedins: string[] = [];
      const preprocessStatuses: string[] = [];
      const finalStatuses: string[] = [];

      const uniqueCompanies = new Map<string, NormalizedLeadInput>();

      for (const lead of rows) {
        const blank = isBlankEmail(lead.email);
        const valid = !blank && isValidEmail(lead.email);
        const preStatus = blank ? "blank_email" : valid ? "pending" : "malformed_email";
        const finStatus = blank
          ? "dropped_blank_email"
          : valid
            ? "pending"
            : "dropped_malformed_email";

        rowNumbers.push(lead.rowNumber);
        rawFirstNames.push(lead.rawFirstName ?? "");
        rawLastNames.push(lead.rawLastName ?? "");
        fullNames.push(lead.fullName ?? "");
        cleanedFirstNames.push(lead.cleanedFirstName ?? "");
        cleanedLastNames.push(lead.cleanedLastName ?? "");
        titles.push(lead.title ?? "");
        titleKeys.push(lead.titleKey ?? "");
        seniorities.push(lead.seniority ?? "");
        departments.push(lead.department ?? "");
        emails.push(lead.email ?? "");
        normalizedEmails.push(lead.normalizedEmail ?? "");
        rawCompanyNames.push(lead.rawCompanyName ?? "");
        cleanedCompanyNames.push(lead.cleanedCompanyName ?? "");
        companyKeys.push(lead.companyKey ?? "name::unknown");
        companyWebsites.push(lead.companyWebsite ?? "");
        companyDomains.push(lead.companyDomain ?? "");
        companySocialHandles.push(lead.companySocialHandles ?? "");
        companyEmployeeCounts.push(lead.companyEmployeeCount ?? "");
        companyIndustries.push(lead.companyIndustry ?? "");
        companyLocations.push(lead.companyLocation ?? "");
        companyCountries.push(lead.companyCountry ?? "");
        linkedins.push(lead.linkedin ?? "");
        preprocessStatuses.push(preStatus);
        finalStatuses.push(finStatus);

        if (valid && lead.companyKey) {
          const existing = uniqueCompanies.get(lead.companyKey);
          if (!existing || (!existing.companyDescription && lead.companyDescription)) {
            uniqueCompanies.set(lead.companyKey, lead);
          }
        }
      }

      await sql`
        INSERT INTO leads (
          campaign_id,
          row_number,
          raw_first_name,
          raw_last_name,
          full_name,
          cleaned_first_name,
          cleaned_last_name,
          title,
          title_key,
          seniority,
          department,
          email,
          normalized_email,
          raw_company_name,
          cleaned_company_name,
          company_key,
          company_website,
          company_domain,
          company_social_handles,
          company_employee_count,
          company_industry,
          company_location,
          company_country,
          linkedin,
          preprocess_status,
          final_status
        )
        SELECT
          ${campaignId}::uuid,
          v.row_number,
          v.raw_first_name,
          v.raw_last_name,
          v.full_name,
          v.cleaned_first_name,
          v.cleaned_last_name,
          v.title,
          v.title_key,
          v.seniority,
          v.department,
          v.email,
          v.normalized_email,
          v.raw_company_name,
          v.cleaned_company_name,
          v.company_key,
          v.company_website,
          v.company_domain,
          v.company_social_handles,
          v.company_employee_count,
          v.company_industry,
          v.company_location,
          v.company_country,
          v.linkedin,
          v.preprocess_status,
          v.final_status
        FROM UNNEST(
          ${rowNumbers}::int[],
          ${rawFirstNames}::text[],
          ${rawLastNames}::text[],
          ${fullNames}::text[],
          ${cleanedFirstNames}::text[],
          ${cleanedLastNames}::text[],
          ${titles}::text[],
          ${titleKeys}::text[],
          ${seniorities}::text[],
          ${departments}::text[],
          ${emails}::text[],
          ${normalizedEmails}::text[],
          ${rawCompanyNames}::text[],
          ${cleanedCompanyNames}::text[],
          ${companyKeys}::text[],
          ${companyWebsites}::text[],
          ${companyDomains}::text[],
          ${companySocialHandles}::text[],
          ${companyEmployeeCounts}::text[],
          ${companyIndustries}::text[],
          ${companyLocations}::text[],
          ${companyCountries}::text[],
          ${linkedins}::text[],
          ${preprocessStatuses}::text[],
          ${finalStatuses}::text[]
        ) AS v(
          row_number,
          raw_first_name,
          raw_last_name,
          full_name,
          cleaned_first_name,
          cleaned_last_name,
          title,
          title_key,
          seniority,
          department,
          email,
          normalized_email,
          raw_company_name,
          cleaned_company_name,
          company_key,
          company_website,
          company_domain,
          company_social_handles,
          company_employee_count,
          company_industry,
          company_location,
          company_country,
          linkedin,
          preprocess_status,
          final_status
        )
      `;

      if (uniqueCompanies.size > 0) {
        const compArr = Array.from(uniqueCompanies.values());
        await sql`
          INSERT INTO campaign_companies (
            campaign_id,
            company_key,
            company_name,
            company_website,
            company_domain,
            company_industry,
            company_industry_tags,
            company_employee_count,
            company_size,
            company_location,
            company_country,
            company_description,
            company_products,
            company_social_handles,
            lead_count,
            fit_status
          )
          SELECT
            ${campaignId}::uuid,
            v.company_key,
            v.company_name,
            v.company_website,
            v.company_domain,
            v.company_industry,
            v.company_industry_tags,
            v.company_employee_count,
            v.company_size,
            v.company_location,
            v.company_country,
            v.company_description,
            v.company_products,
            v.company_social_handles,
            0,
            'pending'
          FROM UNNEST(
            ${compArr.map((c) => c.companyKey)}::text[],
            ${compArr.map((c) => c.rawCompanyName || c.cleanedCompanyName || "Unknown")}::text[],
            ${compArr.map((c) => c.companyWebsite ?? "")}::text[],
            ${compArr.map((c) => c.companyDomain ?? "")}::text[],
            ${compArr.map((c) => c.companyIndustry ?? "")}::text[],
            ${compArr.map((c) => c.companyIndustryTags ?? "")}::text[],
            ${compArr.map((c) => c.companyEmployeeCount ?? "")}::text[],
            ${compArr.map((c) => c.companySize ?? "")}::text[],
            ${compArr.map((c) => c.companyLocation ?? "")}::text[],
            ${compArr.map((c) => c.companyCountry ?? "")}::text[],
            ${compArr.map((c) => c.companyDescription ?? "")}::text[],
            ${compArr.map((c) => c.companyProducts ?? "")}::text[],
            ${compArr.map((c) => c.companySocialHandles ?? "")}::text[]
          ) AS v(
            company_key,
            company_name,
            company_website,
            company_domain,
            company_industry,
            company_industry_tags,
            company_employee_count,
            company_size,
            company_location,
            company_country,
            company_description,
            company_products,
            company_social_handles
          )
          ON CONFLICT (campaign_id, company_key)
          DO UPDATE SET
            company_description = COALESCE(NULLIF(campaign_companies.company_description, ''), EXCLUDED.company_description),
            company_products = COALESCE(NULLIF(campaign_companies.company_products, ''), EXCLUDED.company_products),
            company_industry_tags = COALESCE(NULLIF(campaign_companies.company_industry_tags, ''), EXCLUDED.company_industry_tags)
        `;
      }
    }

    const cappedErrors = parseErrors.slice(0, 100);
    await sql`
      UPDATE campaigns
      SET
        total_imported = total_imported + ${rows.length},
        parse_error_count = parse_error_count + ${parseErrors.length},
        parse_errors = (
          SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
          FROM (
            SELECT elem FROM jsonb_array_elements(COALESCE(campaigns.parse_errors, '[]'::jsonb)) AS elem
            UNION ALL
            SELECT elem FROM jsonb_array_elements(${JSON.stringify(cappedErrors)}::jsonb) AS elem
            LIMIT 100
          ) combined
        ),
        status = CASE WHEN ${Boolean(body.finalizeUpload)} THEN 'queued' ELSE status END,
        resume_step = CASE WHEN ${Boolean(body.finalizeUpload)} THEN 'preprocessing' ELSE resume_step END,
        updated_at = NOW()
      WHERE id = ${campaignId}::uuid
    `;

    return NextResponse.json({
      inserted: rows.length,
      parseErrorsRecorded: parseErrors.length,
      finalized: Boolean(body.finalizeUpload),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to ingest lead batch.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
