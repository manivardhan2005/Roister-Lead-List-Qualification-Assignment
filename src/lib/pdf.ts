/**
 * Extracts readable text from an uploaded ICP PDF buffer.
 * Imports pdf-parse's core parser directly to avoid its index.js debug-file check.
 */
export async function extractTextFromPdf(buffer: Buffer): Promise<string> {
  // @ts-expect-error pdf-parse internal module has no separate type declaration
  const pdfParse = (await import("pdf-parse/lib/pdf-parse.js")).default as (
    buf: Buffer
  ) => Promise<{ text: string; numpages: number }>;

  const result = await pdfParse(buffer);
  const cleaned = (result.text ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (!cleaned) {
    throw new Error("No extractable text found in the uploaded PDF.");
  }

  return cleaned;
}
