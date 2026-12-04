import { NextResponse } from "next/server";
import { processNextChunk } from "@/lib/pipeline";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const result = await processNextChunk(id);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to process batch.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
