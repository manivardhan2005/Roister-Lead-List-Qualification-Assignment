import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { ensureSchema, getDb } from "@/db";
import { campaigns } from "@/db/schema";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await ensureSchema();
    const { id } = await context.params;
    const db = getDb();
    const rows = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
    if (rows.length === 0) {
      return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    }
    return NextResponse.json({ campaign: rows[0] });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to fetch campaign.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await ensureSchema();
    const { id } = await context.params;
    const body = (await req.json()) as {
      name?: string;
      companyFitPrompt?: string;
      titleFitPrompt?: string;
    };

    const updates: Partial<typeof campaigns.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (typeof body.name === "string" && body.name.trim()) {
      updates.name = body.name.trim();
    }
    if (typeof body.companyFitPrompt === "string") {
      updates.companyFitPrompt = body.companyFitPrompt.trim();
    }
    if (typeof body.titleFitPrompt === "string") {
      updates.titleFitPrompt = body.titleFitPrompt.trim();
    }

    const db = getDb();
    const updated = await db
      .update(campaigns)
      .set(updates)
      .where(eq(campaigns.id, id))
      .returning();

    if (updated.length === 0) {
      return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    }

    return NextResponse.json({ campaign: updated[0] });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to update campaign.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await ensureSchema();
    const { id } = await context.params;
    const db = getDb();
    const deleted = await db
      .delete(campaigns)
      .where(eq(campaigns.id, id))
      .returning({ id: campaigns.id });

    if (deleted.length === 0) {
      return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    }
    return NextResponse.json({ deleted: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to delete campaign.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
