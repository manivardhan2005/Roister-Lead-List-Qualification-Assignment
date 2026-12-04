import { eq } from "drizzle-orm";
import { ensureSchema, getDb, getRawSql } from "@/db";
import { campaigns, type CampaignStatus, type ResumeStep } from "@/db/schema";
import { isEmailDomainMatch, isPersonalEmailDrop } from "./cleaning";
import {
  generateQualificationPrompts,
  scoreCompanyBatch,
  scoreTitleBatch,
  type CompanyScoreInput,
  type TitleScoreInput,
} from "./llm";

export interface PipelineSettings {
  companyBatchSize: number;
  titleBatchSize: number;
  concurrency: number;
  model?: string;
}

export const DEFAULT_PIPELINE_SETTINGS: PipelineSettings = {
  companyBatchSize: 10,
  titleBatchSize: 25,
  concurrency: 1,
};

export async function getPipelineSettings(): Promise<PipelineSettings> {
  const isGroq =
    process.env.LLM_PROVIDER?.toLowerCase() === "groq" ||
    Boolean(!process.env.LLM_PROVIDER && process.env.GROQ_API_KEY);
  const providerDefaults: PipelineSettings = isGroq
    ? { companyBatchSize: 8, titleBatchSize: 20, concurrency: 1 }
    : DEFAULT_PIPELINE_SETTINGS;

  try {
    await ensureSchema();
    const sql = getRawSql();
    const rows = (await sql`SELECT value FROM app_settings WHERE key = 'pipeline' LIMIT 1`) as Array<{
      value: Partial<PipelineSettings>;
    }>;
    if (rows.length > 0 && rows[0].value) {
      return {
        companyBatchSize: clampInt(rows[0].value.companyBatchSize, 5, 30, providerDefaults.companyBatchSize),
        titleBatchSize: clampInt(rows[0].value.titleBatchSize, 10, 60, providerDefaults.titleBatchSize),
        concurrency: clampInt(rows[0].value.concurrency, 1, 5, providerDefaults.concurrency),
        model: typeof rows[0].value.model === "string" ? rows[0].value.model : undefined,
      };
    }
  } catch {
    // Fall back to defaults if settings cannot be read
  }
  return providerDefaults;
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export async function recalculateCampaignStats(campaignId: string) {
  const sql = getRawSql();
  const agg = (await sql`
    SELECT
      COUNT(*)::int AS total_imported,
      COUNT(*) FILTER (WHERE preprocess_status = 'blank_email')::int AS blank_email_dropped,
      COUNT(*) FILTER (WHERE preprocess_status = 'malformed_email')::int AS malformed_email_dropped,
      COUNT(*) FILTER (WHERE preprocess_status = 'duplicate_email')::int AS duplicate_email_dropped,
      COUNT(*) FILTER (WHERE preprocess_status = 'passed')::int AS after_cleaning,
      COUNT(*) FILTER (WHERE preprocess_status = 'passed' AND company_fit = 'fit')::int AS company_fit_count,
      COUNT(*) FILTER (WHERE preprocess_status = 'passed' AND company_fit = 'no_fit')::int AS company_no_fit_count,
      COUNT(*) FILTER (WHERE company_fit = 'fit' AND title_fit = 'fit')::int AS title_fit_count,
      COUNT(*) FILTER (WHERE company_fit = 'fit' AND title_fit = 'no_fit')::int AS title_no_fit_count,
      COUNT(*) FILTER (WHERE final_status = 'dropped_personal_email')::int AS personal_email_dropped,
      COUNT(*) FILTER (WHERE final_status = 'dropped_domain_mismatch')::int AS domain_mismatch_dropped,
      COUNT(*) FILTER (WHERE final_status = 'qualified')::int AS final_qualified_count
    FROM leads
    WHERE campaign_id = ${campaignId}
  `) as Array<Record<string, number>>;

  const compAgg = (await sql`
    SELECT
      COUNT(*)::int AS total_unique_companies,
      COUNT(*) FILTER (WHERE fit_status IN ('fit', 'no_fit'))::int AS companies_scored
    FROM campaign_companies
    WHERE campaign_id = ${campaignId} AND lead_count > 0
  `) as Array<Record<string, number>>;

  const titleAgg = (await sql`
    SELECT
      COUNT(*)::int AS total_unique_titles,
      COUNT(*) FILTER (WHERE fit_status IN ('fit', 'no_fit'))::int AS titles_scored
    FROM campaign_titles
    WHERE campaign_id = ${campaignId} AND lead_count > 0
  `) as Array<Record<string, number>>;

  const a = agg[0] ?? {};
  const c = compAgg[0] ?? {};
  const t = titleAgg[0] ?? {};

  await sql`
    UPDATE campaigns
    SET
      total_imported = ${a.total_imported ?? 0},
      blank_email_dropped = ${a.blank_email_dropped ?? 0},
      malformed_email_dropped = ${a.malformed_email_dropped ?? 0},
      duplicate_email_dropped = ${a.duplicate_email_dropped ?? 0},
      after_cleaning = ${a.after_cleaning ?? 0},
      total_unique_companies = ${c.total_unique_companies ?? 0},
      companies_scored = ${c.companies_scored ?? 0},
      company_fit_count = ${a.company_fit_count ?? 0},
      company_no_fit_count = ${a.company_no_fit_count ?? 0},
      total_unique_titles = ${t.total_unique_titles ?? 0},
      titles_scored = ${t.titles_scored ?? 0},
      title_fit_count = ${a.title_fit_count ?? 0},
      title_no_fit_count = ${a.title_no_fit_count ?? 0},
      personal_email_dropped = ${a.personal_email_dropped ?? 0},
      domain_mismatch_dropped = ${a.domain_mismatch_dropped ?? 0},
      final_qualified_count = ${a.final_qualified_count ?? 0},
      updated_at = NOW()
    WHERE id = ${campaignId}
  `;
}

async function runPreprocessingStep(campaignId: string) {
  const sql = getRawSql();

  // Deduplicate remaining valid-format emails globally across the campaign (keep lowest row_number)
  await sql`
    WITH ranked AS (
      SELECT
        id,
        ROW_NUMBER() OVER (PARTITION BY normalized_email ORDER BY row_number ASC, id ASC) AS rn
      FROM leads
      WHERE campaign_id = ${campaignId}
        AND preprocess_status IN ('pending', 'passed')
    )
    UPDATE leads l
    SET
      preprocess_status = CASE WHEN r.rn = 1 THEN 'passed' ELSE 'duplicate_email' END,
      final_status = CASE WHEN r.rn = 1 THEN 'preprocessing_passed' ELSE 'dropped_duplicate_email' END
    FROM ranked r
    WHERE l.id = r.id
  `;

  // Update company lead_counts strictly for leads that passed preprocessing
  await sql`
    UPDATE campaign_companies cc
    SET lead_count = COALESCE(sub.cnt, 0)
    FROM (
      SELECT company_key, COUNT(*)::int AS cnt
      FROM leads
      WHERE campaign_id = ${campaignId} AND preprocess_status = 'passed'
      GROUP BY company_key
    ) sub
    WHERE cc.campaign_id = ${campaignId} AND cc.company_key = sub.company_key
  `;

  // Zero out companies whose leads were all dropped in preprocessing
  await sql`
    UPDATE campaign_companies
    SET lead_count = 0
    WHERE campaign_id = ${campaignId}
      AND company_key NOT IN (
        SELECT DISTINCT company_key
        FROM leads
        WHERE campaign_id = ${campaignId} AND preprocess_status = 'passed' AND company_key IS NOT NULL
      )
  `;

  await recalculateCampaignStats(campaignId);
}

async function populateCampaignTitles(campaignId: string) {
  const sql = getRawSql();
  await sql`
    INSERT INTO campaign_titles (campaign_id, title_key, title, seniority, department, lead_count, fit_status)
    SELECT
      ${campaignId}::uuid,
      COALESCE(NULLIF(title_key, ''), '__empty_title__'),
      COALESCE(NULLIF(MAX(title), ''), '(No Title)'),
      MAX(seniority),
      MAX(department),
      COUNT(*)::int,
      'pending'
    FROM leads
    WHERE campaign_id = ${campaignId}
      AND preprocess_status = 'passed'
      AND company_fit = 'fit'
    GROUP BY COALESCE(NULLIF(title_key, ''), '__empty_title__')
    ON CONFLICT (campaign_id, title_key)
    DO UPDATE SET
      lead_count = EXCLUDED.lead_count
  `;

  // Ensure leads with empty title_key map cleanly
  await sql`
    UPDATE leads
    SET title_key = '__empty_title__'
    WHERE campaign_id = ${campaignId}
      AND preprocess_status = 'passed'
      AND company_fit = 'fit'
      AND (title_key IS NULL OR title_key = '')
  `;
}

async function runCompanyFitBatch(campaignId: string, settings: PipelineSettings, icpText: string | null, prompt: string): Promise<boolean> {
  const sql = getRawSql();
  const limit = settings.companyBatchSize * settings.concurrency;

  const pending = (await sql`
    SELECT
      company_key,
      company_name,
      company_website,
      company_industry,
      company_industry_tags,
      company_employee_count,
      company_size,
      company_location,
      company_country,
      company_description,
      company_products
    FROM campaign_companies
    WHERE campaign_id = ${campaignId}
      AND lead_count > 0
      AND fit_status = 'pending'
    ORDER BY lead_count DESC, company_key ASC
    LIMIT ${limit}
  `) as Array<Record<string, string | null>>;

  if (pending.length === 0) {
    // Sync any already-scored companies to leads just in case, then populate titles
    await sql`
      UPDATE leads l
      SET
        company_fit = cc.fit_status,
        company_fit_reason = cc.fit_reason,
        final_status = CASE
          WHEN cc.fit_status = 'no_fit' THEN 'company_no_fit'
          ELSE l.final_status
        END
      FROM campaign_companies cc
      WHERE l.campaign_id = ${campaignId}
        AND cc.campaign_id = ${campaignId}
        AND l.company_key = cc.company_key
        AND l.preprocess_status = 'passed'
        AND cc.fit_status IN ('fit', 'no_fit')
        AND l.company_fit IS NULL
    `;
    await populateCampaignTitles(campaignId);
    await recalculateCampaignStats(campaignId);
    return true; // step finished
  }

  const mapped: CompanyScoreInput[] = pending.map((r) => ({
    companyKey: r.company_key ?? "",
    companyName: r.company_name ?? "",
    companyWebsite: r.company_website,
    companyIndustry: r.company_industry,
    companyIndustryTags: r.company_industry_tags,
    companyEmployeeCount: r.company_employee_count,
    companySize: r.company_size,
    companyLocation: r.company_location,
    companyCountry: r.company_country,
    companyDescription: r.company_description,
    companyProducts: r.company_products,
  }));

  const chunks: CompanyScoreInput[][] = [];
  for (let i = 0; i < mapped.length; i += settings.companyBatchSize) {
    chunks.push(mapped.slice(i, i + settings.companyBatchSize));
  }

  const chunkResponses = await Promise.all(
    chunks.map((chunk) => scoreCompanyBatch(chunk, prompt, icpText, settings.model))
  );
  const allResults = chunkResponses.flatMap((r) => r.results);
  const unresolvedKeys = chunkResponses.flatMap((r) => r.unresolvedKeys);

  if (allResults.length > 0) {
    const keys = allResults.map((r) => r.key);
    const fits = allResults.map((r) => r.fit);
    const reasons = allResults.map((r) => r.reason);

    await sql`
      UPDATE campaign_companies cc
      SET
        fit_status = v.fit_status,
        fit_reason = v.fit_reason,
        scored_at = CASE WHEN v.fit_status IN ('fit', 'no_fit') THEN NOW() ELSE NULL END
      FROM UNNEST(${keys}::text[], ${fits}::text[], ${reasons}::text[]) AS v(company_key, fit_status, fit_reason)
      WHERE cc.campaign_id = ${campaignId}
        AND cc.company_key = v.company_key
    `;

    const resolvedResults = allResults.filter((r) => r.fit !== "error");
    if (resolvedResults.length > 0) {
      const rKeys = resolvedResults.map((r) => r.key);
      const rFits = resolvedResults.map((r) => r.fit);
      const rReasons = resolvedResults.map((r) => r.reason);

      await sql`
        UPDATE leads l
        SET
          company_fit = v.fit_status,
          company_fit_reason = v.fit_reason,
          final_status = CASE
            WHEN v.fit_status = 'no_fit' THEN 'company_no_fit'
            ELSE 'preprocessing_passed'
          END
        FROM UNNEST(${rKeys}::text[], ${rFits}::text[], ${rReasons}::text[]) AS v(company_key, fit_status, fit_reason)
        WHERE l.campaign_id = ${campaignId}
          AND l.company_key = v.company_key
          AND l.preprocess_status = 'passed'
      `;
    }
  }

  await recalculateCampaignStats(campaignId);
  if (unresolvedKeys.length > 0) {
    throw new Error(
      `LLM returned incomplete company-fit results for ${unresolvedKeys.length} company record(s) after retries. Unresolved records were marked as error; click Recover from Last Batch to retry.`
    );
  }
  return false;
}

async function runTitleFitBatch(campaignId: string, settings: PipelineSettings, icpText: string | null, prompt: string): Promise<boolean> {
  const sql = getRawSql();
  const limit = settings.titleBatchSize * settings.concurrency;

  const pending = (await sql`
    SELECT title_key, title, seniority, department
    FROM campaign_titles
    WHERE campaign_id = ${campaignId}
      AND lead_count > 0
      AND fit_status = 'pending'
    ORDER BY lead_count DESC, title_key ASC
    LIMIT ${limit}
  `) as Array<Record<string, string | null>>;

  if (pending.length === 0) {
    await sql`
      UPDATE leads l
      SET
        title_fit = ct.fit_status,
        title_fit_reason = ct.fit_reason,
        final_status = CASE
          WHEN ct.fit_status = 'no_fit' THEN 'title_no_fit'
          ELSE l.final_status
        END
      FROM campaign_titles ct
      WHERE l.campaign_id = ${campaignId}
        AND ct.campaign_id = ${campaignId}
        AND l.title_key = ct.title_key
        AND l.preprocess_status = 'passed'
        AND l.company_fit = 'fit'
        AND ct.fit_status IN ('fit', 'no_fit')
        AND l.title_fit IS NULL
    `;
    await recalculateCampaignStats(campaignId);
    return true;
  }

  const mapped: TitleScoreInput[] = pending.map((r) => ({
    titleKey: r.title_key ?? "",
    title: r.title ?? "",
    seniority: r.seniority,
    department: r.department,
  }));

  const chunks: TitleScoreInput[][] = [];
  for (let i = 0; i < mapped.length; i += settings.titleBatchSize) {
    chunks.push(mapped.slice(i, i + settings.titleBatchSize));
  }

  const chunkResponses = await Promise.all(
    chunks.map((chunk) => scoreTitleBatch(chunk, prompt, icpText, settings.model))
  );
  const allResults = chunkResponses.flatMap((r) => r.results);
  const unresolvedKeys = chunkResponses.flatMap((r) => r.unresolvedKeys);

  if (allResults.length > 0) {
    const keys = allResults.map((r) => r.key);
    const fits = allResults.map((r) => r.fit);
    const reasons = allResults.map((r) => r.reason);

    await sql`
      UPDATE campaign_titles ct
      SET
        fit_status = v.fit_status,
        fit_reason = v.fit_reason,
        scored_at = CASE WHEN v.fit_status IN ('fit', 'no_fit') THEN NOW() ELSE NULL END
      FROM UNNEST(${keys}::text[], ${fits}::text[], ${reasons}::text[]) AS v(title_key, fit_status, fit_reason)
      WHERE ct.campaign_id = ${campaignId}
        AND ct.title_key = v.title_key
    `;

    const resolvedResults = allResults.filter((r) => r.fit !== "error");
    if (resolvedResults.length > 0) {
      const rKeys = resolvedResults.map((r) => r.key);
      const rFits = resolvedResults.map((r) => r.fit);
      const rReasons = resolvedResults.map((r) => r.reason);

      await sql`
        UPDATE leads l
        SET
          title_fit = v.fit_status,
          title_fit_reason = v.fit_reason,
          final_status = CASE
            WHEN v.fit_status = 'no_fit' THEN 'title_no_fit'
            ELSE 'preprocessing_passed'
          END
        FROM UNNEST(${rKeys}::text[], ${rFits}::text[], ${rReasons}::text[]) AS v(title_key, fit_status, fit_reason)
        WHERE l.campaign_id = ${campaignId}
          AND l.title_key = v.title_key
          AND l.preprocess_status = 'passed'
          AND l.company_fit = 'fit'
      `;
    }
  }

  await recalculateCampaignStats(campaignId);
  if (unresolvedKeys.length > 0) {
    throw new Error(
      `LLM returned incomplete title-fit results for ${unresolvedKeys.length} title record(s) after retries. Unresolved records were marked as error; click Recover from Last Batch to retry.`
    );
  }
  return false;
}

async function runPostChecksBatch(campaignId: string): Promise<boolean> {
  const sql = getRawSql();
  const batch = (await sql`
    SELECT
      id::text,
      normalized_email,
      company_website,
      raw_company_name,
      company_social_handles
    FROM leads
    WHERE campaign_id = ${campaignId}
      AND preprocess_status = 'passed'
      AND company_fit = 'fit'
      AND title_fit = 'fit'
      AND post_check_status IS NULL
    ORDER BY row_number ASC
    LIMIT 1000
  `) as Array<{
    id: string;
    normalized_email: string | null;
    company_website: string | null;
    raw_company_name: string | null;
    company_social_handles: string | null;
  }>;

  if (batch.length === 0) {
    await recalculateCampaignStats(campaignId);
    return true;
  }

  const ids: string[] = [];
  const postStatuses: string[] = [];
  const finalStatuses: string[] = [];

  for (const row of batch) {
    const email = row.normalized_email ?? "";
    let postStatus = "passed";
    let finalStatus = "qualified";

    if (isPersonalEmailDrop(email, row.company_website, row.raw_company_name)) {
      postStatus = "personal_email";
      finalStatus = "dropped_personal_email";
    } else if (
      !isEmailDomainMatch(
        email,
        row.company_website,
        row.raw_company_name,
        row.company_social_handles
      )
    ) {
      postStatus = "domain_mismatch";
      finalStatus = "dropped_domain_mismatch";
    }

    ids.push(row.id);
    postStatuses.push(postStatus);
    finalStatuses.push(finalStatus);
  }

  await sql`
    UPDATE leads l
    SET
      post_check_status = v.post_status,
      final_status = v.final_status
    FROM UNNEST(${ids}::uuid[], ${postStatuses}::text[], ${finalStatuses}::text[]) AS v(id, post_status, final_status)
    WHERE l.id = v.id
  `;

  await recalculateCampaignStats(campaignId);
  return false;
}

async function setCampaignStatus(
  campaignId: string,
  status: CampaignStatus,
  resumeStep: ResumeStep | null,
  extra?: { lastError?: string | null; stopRequested?: boolean }
) {
  const db = getDb();
  await db
    .update(campaigns)
    .set({
      status,
      resumeStep,
      ...(extra?.lastError !== undefined ? { lastError: extra.lastError } : {}),
      ...(extra?.stopRequested !== undefined ? { stopRequested: extra.stopRequested } : {}),
      updatedAt: new Date(),
    })
    .where(eq(campaigns.id, campaignId));
}

export async function processNextChunk(campaignId: string) {
  await ensureSchema();
  const db = getDb();
  const rows = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
  if (rows.length === 0) {
    throw new Error("Campaign not found.");
  }

  let campaign = rows[0];

  if (campaign.status === "completed") {
    return { done: true, campaign };
  }

  if (campaign.status === "paused") {
    return { done: true, paused: true, campaign };
  }

  if (campaign.stopRequested) {
    const step: ResumeStep =
      (campaign.resumeStep as ResumeStep | null) ??
      (campaign.status === "queued" ? "preprocessing" : (campaign.status as ResumeStep));
    await setCampaignStatus(campaignId, "paused", step, { stopRequested: false });
    const updated = (await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1))[0];
    return { done: true, paused: true, campaign: updated };
  }

  const settings = await getPipelineSettings();

  try {
    let activeStep: ResumeStep =
      campaign.status === "queued" || campaign.status === "uploading"
        ? "preprocessing"
        : campaign.status === "failed"
          ? campaign.resumeStep ?? "preprocessing"
          : (campaign.status as ResumeStep);

    if (activeStep === "preprocessing") {
      await setCampaignStatus(campaignId, "preprocessing", "preprocessing", { lastError: null });
      await runPreprocessingStep(campaignId);
      const nextStep: ResumeStep = "generating_prompts";
      await setCampaignStatus(campaignId, nextStep, nextStep);
    } else if (activeStep === "generating_prompts") {
      await setCampaignStatus(campaignId, "generating_prompts", "generating_prompts", { lastError: null });
      if (!campaign.companyFitPrompt?.trim() || !campaign.titleFitPrompt?.trim()) {
        const prompts = await generateQualificationPrompts(
          campaign.icpText ?? "",
          settings.model
        );
        await db
          .update(campaigns)
          .set({
            companyFitPrompt: campaign.companyFitPrompt?.trim() || prompts.companyFitPrompt,
            titleFitPrompt: campaign.titleFitPrompt?.trim() || prompts.titleFitPrompt,
            updatedAt: new Date(),
          })
          .where(eq(campaigns.id, campaignId));
      }
      await setCampaignStatus(campaignId, "company_fit", "company_fit");
    } else if (activeStep === "company_fit") {
      await setCampaignStatus(campaignId, "company_fit", "company_fit", { lastError: null });
      const finished = await runCompanyFitBatch(
        campaignId,
        settings,
        campaign.icpText,
        campaign.companyFitPrompt ?? ""
      );
      if (finished) {
        await setCampaignStatus(campaignId, "title_fit", "title_fit");
      }
    } else if (activeStep === "title_fit") {
      await setCampaignStatus(campaignId, "title_fit", "title_fit", { lastError: null });
      const finished = await runTitleFitBatch(
        campaignId,
        settings,
        campaign.icpText,
        campaign.titleFitPrompt ?? ""
      );
      if (finished) {
        await setCampaignStatus(campaignId, "post_checks", "post_checks");
      }
    } else if (activeStep === "post_checks") {
      await setCampaignStatus(campaignId, "post_checks", "post_checks", { lastError: null });
      const finished = await runPostChecksBatch(campaignId);
      if (finished) {
        await setCampaignStatus(campaignId, "completed", null, { stopRequested: false });
      }
    }

    // Re-check stopRequested after completing the batch so user pause takes effect cleanly at batch boundary
    const latest = (await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1))[0];
    if (latest.stopRequested && latest.status !== "completed") {
      await setCampaignStatus(campaignId, "paused", (latest.resumeStep as ResumeStep) ?? activeStep, {
        stopRequested: false,
      });
    }

    campaign = (await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1))[0];
    return {
      done: campaign.status === "completed" || campaign.status === "paused",
      paused: campaign.status === "paused",
      campaign,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const failedStep =
      campaign.status === "queued" || campaign.status === "uploading"
        ? "preprocessing"
        : (campaign.resumeStep ?? (campaign.status as ResumeStep));
    await setCampaignStatus(campaignId, "failed", failedStep, {
      lastError: message,
      stopRequested: false,
    });
    const updated = (await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1))[0];
    return { done: true, error: message, campaign: updated };
  }
}
