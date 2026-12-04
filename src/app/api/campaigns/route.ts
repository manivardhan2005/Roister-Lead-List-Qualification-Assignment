import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { ensureSchema, getDb } from "@/db";
import { campaigns } from "@/db/schema";
import { extractTextFromPdf } from "@/lib/pdf";

export const runtime = "nodejs";

export async function GET() {
  try {
    await ensureSchema();
    const db = getDb();
    const list = await db
      .select({
        id: campaigns.id,
        name: campaigns.name,
        status: campaigns.status,
        resumeStep: campaigns.resumeStep,
        csvFilename: campaigns.csvFilename,
        icpFilename: campaigns.icpFilename,
        totalImported: campaigns.totalImported,
        afterCleaning: campaigns.afterCleaning,
        totalUniqueCompanies: campaigns.totalUniqueCompanies,
        companiesScored: campaigns.companiesScored,
        companyFitCount: campaigns.companyFitCount,
        totalUniqueTitles: campaigns.totalUniqueTitles,
        titlesScored: campaigns.titlesScored,
        titleFitCount: campaigns.titleFitCount,
        finalQualifiedCount: campaigns.finalQualifiedCount,
        createdAt: campaigns.createdAt,
        updatedAt: campaigns.updatedAt,
      })
      .from(campaigns)
      .orderBy(desc(campaigns.createdAt));

    return NextResponse.json({ campaigns: list });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load campaigns.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    await ensureSchema();
    const contentType = req.headers.get("content-type") ?? "";
    let name = "";
    let csvFilename = "leads.csv";
    let icpFilename = "icp.pdf";
    let icpText = "";

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      name = String(formData.get("name") ?? "").trim();
      csvFilename = String(formData.get("csvFilename") ?? "leads.csv").trim();
      const icpFile = formData.get("icpFile");
      const rawIcpText = formData.get("icpText");

      if (icpFile instanceof File && icpFile.size > 0) {
        icpFilename = icpFile.name || "icp.pdf";
        const buffer = Buffer.from(await icpFile.arrayBuffer());
        icpText = await extractTextFromPdf(buffer);
      } else if (typeof rawIcpText === "string" && rawIcpText.trim()) {
        icpText = rawIcpText.trim();
      }
    } else {
      const body = (await req.json()) as {
        name?: string;
        csvFilename?: string;
        icpFilename?: string;
        icpText?: string;
      };
      name = (body.name ?? "").trim();
      csvFilename = (body.csvFilename ?? "leads.csv").trim();
      icpFilename = (body.icpFilename ?? "icp.pdf").trim();
      icpText = (body.icpText ?? "").trim();
    }

    if (!name) {
      return NextResponse.json({ error: "Campaign name is required." }, { status: 400 });
    }
    if (!icpText) {
      return NextResponse.json({ error: "ICP PDF (with readable text) is required." }, { status: 400 });
    }

    const db = getDb();
    const [created] = await db
      .insert(campaigns)
      .values({
        name,
        status: "uploading",
        resumeStep: "preprocessing",
        csvFilename,
        icpFilename,
        icpText,
      })
      .returning();

    return NextResponse.json({ campaign: created }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create campaign.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
