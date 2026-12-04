import { NextResponse } from "next/server";
import { and, asc, eq, ilike, or, sql as drizzleSql } from "drizzle-orm";
import { ensureSchema, getDb } from "@/db";
import { leads } from "@/db/schema";

export const runtime = "nodejs";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await ensureSchema();
    const { id: campaignId } = await context.params;
    const { searchParams } = new URL(req.url);

    const page = Math.max(1, Number(searchParams.get("page") ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(10, Number(searchParams.get("pageSize") ?? 50) || 50));
    const companyFit = searchParams.get("companyFit") ?? "all";
    const titleFit = searchParams.get("titleFit") ?? "all";
    const status = searchParams.get("status") ?? "all";
    const search = (searchParams.get("search") ?? "").trim();

    const conditions = [eq(leads.campaignId, campaignId)];

    if (companyFit === "fit" || companyFit === "no_fit") {
      conditions.push(eq(leads.companyFit, companyFit));
    }
    if (titleFit === "fit" || titleFit === "no_fit") {
      conditions.push(eq(leads.titleFit, titleFit));
    }
    if (status && status !== "all") {
      conditions.push(eq(leads.finalStatus, status as typeof leads.$inferSelect.finalStatus));
    }
    if (search) {
      const pattern = `%${search}%`;
      const searchCond = or(
        ilike(leads.email, pattern),
        ilike(leads.cleanedFirstName, pattern),
        ilike(leads.cleanedLastName, pattern),
        ilike(leads.cleanedCompanyName, pattern),
        ilike(leads.title, pattern)
      );
      if (searchCond) conditions.push(searchCond);
    }

    const whereClause = and(...conditions);
    const db = getDb();

    const [countResult, items] = await Promise.all([
      db
        .select({ count: drizzleSql<number>`count(*)::int` })
        .from(leads)
        .where(whereClause),
      db
        .select({
          id: leads.id,
          rowNumber: leads.rowNumber,
          email: leads.email,
          normalizedEmail: leads.normalizedEmail,
          rawFirstName: leads.rawFirstName,
          cleanedFirstName: leads.cleanedFirstName,
          rawLastName: leads.rawLastName,
          cleanedLastName: leads.cleanedLastName,
          title: leads.title,
          rawCompanyName: leads.rawCompanyName,
          cleanedCompanyName: leads.cleanedCompanyName,
          companyWebsite: leads.companyWebsite,
          companyIndustry: leads.companyIndustry,
          companyEmployeeCount: leads.companyEmployeeCount,
          companyLocation: leads.companyLocation,
          linkedin: leads.linkedin,
          preprocessStatus: leads.preprocessStatus,
          companyFit: leads.companyFit,
          companyFitReason: leads.companyFitReason,
          titleFit: leads.titleFit,
          titleFitReason: leads.titleFitReason,
          postCheckStatus: leads.postCheckStatus,
          finalStatus: leads.finalStatus,
        })
        .from(leads)
        .where(whereClause)
        .orderBy(asc(leads.rowNumber))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
    ]);

    const total = countResult[0]?.count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    return NextResponse.json({
      items,
      total,
      page,
      pageSize,
      totalPages,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to fetch leads.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
