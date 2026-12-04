import { eq } from "drizzle-orm";
import { ensureSchema, getDb, getRawSql } from "@/db";
import { campaigns } from "@/db/schema";

export const runtime = "nodejs";

function escapeCsvCell(value: string | null | undefined): string {
  const str = value ?? "";
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  await ensureSchema();
  const { id: campaignId } = await context.params;
  const { searchParams } = new URL(req.url);
  const scope = searchParams.get("scope") === "all" ? "all" : "qualified";

  const db = getDb();
  const rows = await db
    .select({ name: campaigns.name })
    .from(campaigns)
    .where(eq(campaigns.id, campaignId))
    .limit(1);

  if (rows.length === 0) {
    return new Response("Campaign not found", { status: 404 });
  }

  const safeName = rows[0].name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "campaign";
  const filename = `${safeName}-${scope}-leads.csv`;
  const sql = getRawSql();
  const encoder = new TextEncoder();

  const headers = [
    "Email",
    "First Name",
    "Last Name",
    "Title",
    "Company Name",
    "Company Website",
    "Company Industry",
    "Company Employee Count",
    "Company Location",
    "Company Country",
    "LinkedIn",
    "Company Fit",
    "Company Fit Reason",
    "Title Fit",
    "Title Fit Reason",
    "Status",
  ];

  const stream = new ReadableStream({
    async start(controller) {
      try {
        controller.enqueue(encoder.encode(`\uFEFF${headers.map(escapeCsvCell).join(",")}\r\n`));

        let lastRow = 0;
        const batchSize = 2000;

        while (true) {
          const chunk =
            scope === "qualified"
              ? ((await sql`
                  SELECT
                    row_number,
                    normalized_email,
                    cleaned_first_name,
                    cleaned_last_name,
                    title,
                    cleaned_company_name,
                    company_website,
                    company_industry,
                    company_employee_count,
                    company_location,
                    company_country,
                    linkedin,
                    company_fit,
                    company_fit_reason,
                    title_fit,
                    title_fit_reason,
                    final_status
                  FROM leads
                  WHERE campaign_id = ${campaignId}::uuid
                    AND final_status = 'qualified'
                    AND row_number > ${lastRow}
                  ORDER BY row_number ASC
                  LIMIT ${batchSize}
                `) as Array<Record<string, string | number | null>>)
              : ((await sql`
                  SELECT
                    row_number,
                    COALESCE(NULLIF(normalized_email, ''), email) AS normalized_email,
                    cleaned_first_name,
                    cleaned_last_name,
                    title,
                    cleaned_company_name,
                    company_website,
                    company_industry,
                    company_employee_count,
                    company_location,
                    company_country,
                    linkedin,
                    company_fit,
                    company_fit_reason,
                    title_fit,
                    title_fit_reason,
                    final_status
                  FROM leads
                  WHERE campaign_id = ${campaignId}::uuid
                    AND row_number > ${lastRow}
                  ORDER BY row_number ASC
                  LIMIT ${batchSize}
                `) as Array<Record<string, string | number | null>>);

          if (chunk.length === 0) break;

          const lines: string[] = [];
          for (const r of chunk) {
            lastRow = Number(r.row_number);
            lines.push(
              [
                escapeCsvCell(String(r.normalized_email ?? "")),
                escapeCsvCell(String(r.cleaned_first_name ?? "")),
                escapeCsvCell(String(r.cleaned_last_name ?? "")),
                escapeCsvCell(String(r.title ?? "")),
                escapeCsvCell(String(r.cleaned_company_name ?? "")),
                escapeCsvCell(String(r.company_website ?? "")),
                escapeCsvCell(String(r.company_industry ?? "")),
                escapeCsvCell(String(r.company_employee_count ?? "")),
                escapeCsvCell(String(r.company_location ?? "")),
                escapeCsvCell(String(r.company_country ?? "")),
                escapeCsvCell(String(r.linkedin ?? "")),
                escapeCsvCell(String(r.company_fit ?? "")),
                escapeCsvCell(String(r.company_fit_reason ?? "")),
                escapeCsvCell(String(r.title_fit ?? "")),
                escapeCsvCell(String(r.title_fit_reason ?? "")),
                escapeCsvCell(String(r.final_status ?? "")),
              ].join(",")
            );
          }

          controller.enqueue(encoder.encode(`${lines.join("\r\n")}\r\n`));
          if (chunk.length < batchSize) break;
        }

        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
