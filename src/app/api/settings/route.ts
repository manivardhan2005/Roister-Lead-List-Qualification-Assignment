import { NextResponse } from "next/server";
import { ensureSchema, getRawSql } from "@/db";
import { resolveLlmConfig } from "@/lib/llm";
import { getPipelineSettings, type PipelineSettings } from "@/lib/pipeline";

export const runtime = "nodejs";

export async function GET() {
  try {
    const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);
    let llmStatus: { configured: boolean; provider?: string; model?: string; error?: string } = {
      configured: false,
    };

    const settings = hasDatabaseUrl
      ? await getPipelineSettings()
      : { companyBatchSize: 15, titleBatchSize: 30, concurrency: 2 };

    try {
      const cfg = resolveLlmConfig(settings.model);
      llmStatus = { configured: true, provider: cfg.provider, model: cfg.model };
    } catch (err) {
      llmStatus = { configured: false, error: err instanceof Error ? err.message : "Not configured" };
    }

    return NextResponse.json({
      settings,
      environment: {
        hasDatabaseUrl,
        ...llmStatus,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load settings.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    await ensureSchema();
    const body = (await req.json()) as Partial<PipelineSettings>;
    const sanitized: PipelineSettings = {
      companyBatchSize: Math.max(5, Math.min(30, Math.round(Number(body.companyBatchSize) || 15))),
      titleBatchSize: Math.max(10, Math.min(60, Math.round(Number(body.titleBatchSize) || 30))),
      concurrency: Math.max(1, Math.min(5, Math.round(Number(body.concurrency) || 2))),
      model: typeof body.model === "string" && body.model.trim() ? body.model.trim() : undefined,
    };

    const sql = getRawSql();
    await sql`
      INSERT INTO app_settings (key, value, updated_at)
      VALUES ('pipeline', ${JSON.stringify(sanitized)}::jsonb, NOW())
      ON CONFLICT (key)
      DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
    `;

    return NextResponse.json({ settings: sanitized });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to save settings.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
