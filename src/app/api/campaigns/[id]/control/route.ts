import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { ensureSchema, getDb, getRawSql } from "@/db";
import { campaigns, type ResumeStep } from "@/db/schema";
import { generateQualificationPrompts } from "@/lib/llm";
import { getPipelineSettings, recalculateCampaignStats } from "@/lib/pipeline";

export const runtime = "nodejs";

type ControlBody =
  | { action: "pause" }
  | { action: "resume" }
  | { action: "regenerate_prompts" }
  | { action: "rerun"; scope?: "company_fit" | "title_fit" | "all" };

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await ensureSchema();
    const { id } = await context.params;
    const body = (await req.json()) as ControlBody;
    const db = getDb();
    const sql = getRawSql();

    const rows = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
    if (rows.length === 0) {
      return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    }
    const campaign = rows[0];

    if (body.action === "pause") {
      if (campaign.status === "completed" || campaign.status === "paused") {
        return NextResponse.json({ campaign });
      }
      const step: ResumeStep =
        (campaign.resumeStep as ResumeStep | null) ??
        (campaign.status === "queued" || campaign.status === "uploading"
          ? "preprocessing"
          : (campaign.status as ResumeStep));

      await db
        .update(campaigns)
        .set({
          stopRequested: true,
          status: campaign.status === "queued" ? "paused" : campaign.status,
          resumeStep: step,
          updatedAt: new Date(),
        })
        .where(eq(campaigns.id, id));
    } else if (body.action === "resume") {
      const step: ResumeStep =
        campaign.resumeStep ??
        (campaign.status === "failed" || campaign.status === "paused"
          ? "preprocessing"
          : (campaign.status as ResumeStep));

      // Reset any previously unresolved 'error' items back to 'pending' so recovery retries them
      await sql`
        UPDATE campaign_companies
        SET fit_status = 'pending', fit_reason = NULL
        WHERE campaign_id = ${id}::uuid AND fit_status = 'error'
      `;
      await sql`
        UPDATE campaign_titles
        SET fit_status = 'pending', fit_reason = NULL
        WHERE campaign_id = ${id}::uuid AND fit_status = 'error'
      `;

      await db
        .update(campaigns)
        .set({
          stopRequested: false,
          status: step === "preprocessing" && campaign.afterCleaning === 0 ? "queued" : step,
          resumeStep: step,
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(campaigns.id, id));
    } else if (body.action === "regenerate_prompts") {
      const settings = await getPipelineSettings();
      const prompts = await generateQualificationPrompts(campaign.icpText ?? "", settings.model);
      await db
        .update(campaigns)
        .set({
          companyFitPrompt: prompts.companyFitPrompt,
          titleFitPrompt: prompts.titleFitPrompt,
          updatedAt: new Date(),
        })
        .where(eq(campaigns.id, id));
    } else if (body.action === "rerun") {
      const scope = body.scope ?? "company_fit";
      if (scope === "title_fit") {
        await sql`UPDATE campaign_titles SET fit_status = 'pending', fit_reason = NULL, scored_at = NULL WHERE campaign_id = ${id}::uuid`;
        await sql`
          UPDATE leads
          SET
            title_fit = NULL,
            title_fit_reason = NULL,
            post_check_status = NULL,
            final_status = 'preprocessing_passed'
          WHERE campaign_id = ${id}::uuid
            AND preprocess_status = 'passed'
            AND company_fit = 'fit'
        `;
        await recalculateCampaignStats(id);
        await db
          .update(campaigns)
          .set({
            status: "title_fit",
            resumeStep: "title_fit",
            stopRequested: false,
            lastError: null,
            updatedAt: new Date(),
          })
          .where(eq(campaigns.id, id));
      } else {
        await sql`UPDATE campaign_companies SET fit_status = 'pending', fit_reason = NULL, scored_at = NULL WHERE campaign_id = ${id}::uuid`;
        await sql`DELETE FROM campaign_titles WHERE campaign_id = ${id}::uuid`;
        await sql`
          UPDATE leads
          SET
            company_fit = NULL,
            company_fit_reason = NULL,
            title_fit = NULL,
            title_fit_reason = NULL,
            post_check_status = NULL,
            final_status = CASE WHEN preprocess_status = 'passed' THEN 'preprocessing_passed' ELSE final_status END
          WHERE campaign_id = ${id}::uuid
            AND preprocess_status = 'passed'
        `;
        await recalculateCampaignStats(id);
        const nextStep: ResumeStep = scope === "all" ? "preprocessing" : "company_fit";
        await db
          .update(campaigns)
          .set({
            status: nextStep,
            resumeStep: nextStep,
            stopRequested: false,
            lastError: null,
            updatedAt: new Date(),
          })
          .where(eq(campaigns.id, id));
      }
    } else {
      return NextResponse.json({ error: "Unsupported control action." }, { status: 400 });
    }

    const updated = (await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1))[0];
    return NextResponse.json({ campaign: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to control job.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
