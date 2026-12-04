"use client";

import { useState, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Papa from "papaparse";
import { Upload, FileText, FileSpreadsheet, ArrowLeft, Loader2, CheckCircle2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { mapCsvRowToLead, type NormalizedLeadInput } from "@/lib/csv-mapper";
import type { ParseErrorItem } from "@/db/schema";

export default function NewCampaignPage() {
  const router = useRouter();
  const csvInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState("");
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [icpFile, setIcpFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  function handleCsvDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) setCsvFile(file);
  }

  function handlePdfDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) setIcpFile(file);
  }

  async function parseAndUploadCsv(campaignId: string, file: File) {
    const seenCompanyDescriptions = new Set<string>();
    let batch: NormalizedLeadInput[] = [];
    let batchBytes = 0;
    let parseErrors: ParseErrorItem[] = [];
    let rowNumber = 1;
    let uploadedRows = 0;

    async function flushBatch(finalize: boolean) {
      if (batch.length === 0 && parseErrors.length === 0 && !finalize) return;
      const payload = {
        leads: batch,
        parseErrors,
        finalizeUpload: finalize,
      };
      const count = batch.length;
      batch = [];
      batchBytes = 0;
      parseErrors = [];

      const res = await fetch(`/api/campaigns/${campaignId}/leads/batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errData = (await res.json()) as { error?: string };
        throw new Error(errData.error || "Failed to upload lead batch");
      }
      uploadedRows += count;
      setUploadStatus(`Importing leads... (${uploadedRows.toLocaleString()} rows uploaded)`);
    }

    await new Promise<void>((resolve, reject) => {
      let aborted = false;

      Papa.parse<Record<string, string>>(file, {
        header: true,
        skipEmptyLines: "greedy",
        transformHeader: (header) => header.replace(/^\uFEFF/, "").trim(),
        chunkSize: 1024 * 512, // 512 KB chunks for smooth streaming on 30k+ rows
        chunk: async (results, parser) => {
          if (aborted) return;
          parser.pause();
          try {
            const totalSize = Math.max(1, file.size);
            const cursor = (results.meta as { cursor?: number }).cursor ?? 0;
            setUploadProgress(Math.min(95, Math.round((cursor / totalSize) * 100)));

            const errorRows = new Set<number>();
            for (const err of results.errors ?? []) {
              if (typeof err.row === "number") {
                errorRows.add(err.row);
                parseErrors.push({
                  row: rowNumber + err.row + 1,
                  message: err.message || err.code || "CSV parse error",
                });
              }
            }

            for (let i = 0; i < results.data.length; i++) {
              rowNumber++;
              if (errorRows.has(i)) continue;
              const rawRow = results.data[i];
              if (!rawRow || Object.keys(rawRow).length === 0) continue;

              const mapped = mapCsvRowToLead(rawRow, rowNumber);
              if (mapped.companyKey && seenCompanyDescriptions.has(mapped.companyKey)) {
                mapped.companyDescription = "";
                mapped.companyProducts = "";
                mapped.companyIndustryTags = "";
              } else if (mapped.companyKey && mapped.companyDescription) {
                seenCompanyDescriptions.add(mapped.companyKey);
              }

              const approxBytes =
                (mapped.companyDescription?.length ?? 0) +
                (mapped.companyProducts?.length ?? 0) +
                450;
              batch.push(mapped);
              batchBytes += approxBytes;

              if (batch.length >= 350 || batchBytes >= 1_200_000) {
                await flushBatch(false);
              }
            }

            parser.resume();
          } catch (err) {
            aborted = true;
            parser.abort();
            reject(err);
          }
        },
        complete: async () => {
          if (aborted) return;
          try {
            await flushBatch(true);
            setUploadProgress(100);
            resolve();
          } catch (err) {
            reject(err);
          }
        },
        error: (err) => {
          aborted = true;
          reject(new Error(err.message || "Failed to parse CSV"));
        },
      });
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError("Please enter a campaign name.");
      return;
    }
    if (!csvFile) {
      setError("Please upload a leads CSV file.");
      return;
    }
    if (!icpFile) {
      setError("Please upload an ICP PDF document.");
      return;
    }

    setSubmitting(true);
    setUploadStatus("Extracting ICP PDF and creating campaign...");
    setUploadProgress(5);

    try {
      const formData = new FormData();
      formData.append("name", name.trim());
      formData.append("csvFilename", csvFile.name);
      formData.append("icpFile", icpFile);

      const createRes = await fetch("/api/campaigns", {
        method: "POST",
        body: formData,
      });
      const createData = (await createRes.json()) as {
        campaign?: { id: string };
        error?: string;
      };
      if (!createRes.ok || !createData.campaign) {
        throw new Error(createData.error || "Failed to create campaign");
      }

      const campaignId = createData.campaign.id;
      setUploadStatus("Streaming and importing CSV leads...");
      await parseAndUploadCsv(campaignId, csvFile);

      router.push(`/campaigns/${campaignId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create campaign");
      setSubmitting(false);
      setUploadStatus(null);
    }
  }

  return (
    <AppShell>
      <div className="mb-6 flex items-center gap-3">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Create Campaign</h1>
      </div>

      <form
        onSubmit={handleSubmit}
        className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8"
      >
        {error && (
          <div className="mb-5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
          </div>
        )}

        <div className="space-y-6">
          <div>
            <label
              htmlFor="campaign-name"
              className="mb-1.5 block text-sm font-medium text-slate-800"
            >
              Campaign Name
            </label>
            <input
              id="campaign-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={submitting}
              placeholder="e.g. Honeybadger - Tech Companies"
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:bg-slate-50"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-800">
              Upload Leads CSV
            </label>
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleCsvDrop}
              onClick={() => !submitting && csvInputRef.current?.click()}
              className={`cursor-pointer rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                csvFile
                  ? "border-emerald-300 bg-emerald-50/40"
                  : "border-slate-300 bg-slate-50/50 hover:border-blue-400 hover:bg-blue-50/30"
              }`}
            >
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                disabled={submitting}
                onChange={(e) => setCsvFile(e.target.files?.[0] ?? null)}
              />
              {csvFile ? (
                <div className="flex flex-col items-center gap-1.5">
                  <div className="flex items-center gap-2 text-sm font-medium text-emerald-700">
                    <CheckCircle2 className="h-5 w-5" />
                    <FileSpreadsheet className="h-4 w-4" />
                    <span>{csvFile.name}</span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {(csvFile.size / (1024 * 1024)).toFixed(2)} MB — Click to change file
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1.5">
                  <Upload className="h-6 w-6 text-slate-400" />
                  <p className="text-sm text-slate-700">
                    Drag and drop your CSV here, or{" "}
                    <span className="font-medium text-blue-600">choose file</span>
                  </p>
                  <p className="text-xs text-slate-400">CSV (up to ~30,000+ rows supported)</p>
                </div>
              )}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-800">
              Upload ICP (PDF)
            </label>
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={handlePdfDrop}
              onClick={() => !submitting && pdfInputRef.current?.click()}
              className={`cursor-pointer rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                icpFile
                  ? "border-emerald-300 bg-emerald-50/40"
                  : "border-slate-300 bg-slate-50/50 hover:border-blue-400 hover:bg-blue-50/30"
              }`}
            >
              <input
                ref={pdfInputRef}
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                disabled={submitting}
                onChange={(e) => setIcpFile(e.target.files?.[0] ?? null)}
              />
              {icpFile ? (
                <div className="flex flex-col items-center gap-1.5">
                  <div className="flex items-center gap-2 text-sm font-medium text-emerald-700">
                    <CheckCircle2 className="h-5 w-5" />
                    <FileText className="h-4 w-4" />
                    <span>{icpFile.name}</span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {(icpFile.size / 1024).toFixed(1)} KB — Click to change file
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1.5">
                  <Upload className="h-6 w-6 text-slate-400" />
                  <p className="text-sm text-slate-700">
                    Drag and drop your ICP here, or{" "}
                    <span className="font-medium text-blue-600">choose file</span>
                  </p>
                  <p className="text-xs text-slate-400">PDF (ICP / Targeting Definition)</p>
                </div>
              )}
            </div>
          </div>

          {submitting && (
            <div className="rounded-lg border border-blue-100 bg-blue-50/60 p-4">
              <div className="mb-2 flex items-center justify-between text-xs font-medium text-blue-800">
                <span className="flex items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {uploadStatus}
                </span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-blue-100">
                <div
                  className="h-full rounded-full bg-blue-600 transition-all duration-300"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-5">
            <Link
              href="/"
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white shadow-sm hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              Create Campaign
            </button>
          </div>
        </div>
      </form>
    </AppShell>
  );
}
