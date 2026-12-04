"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";

interface ParseErrorItem {
  row: number;
  message: string;
  rawPreview?: string;
}

interface CampaignRecord {
  id: string;
  name: string;
  status: string;
  resumeStep: string | null;
  stopRequested: boolean;
  csvFilename: string | null;
  icpFilename: string | null;
  icpText: string | null;
  companyFitPrompt: string | null;
  titleFitPrompt: string | null;
  parseErrors: ParseErrorItem[];
  parseErrorCount: number;
  totalImported: number;
  blankEmailDropped: number;
  malformedEmailDropped: number;
  duplicateEmailDropped: number;
  afterCleaning: number;
  totalUniqueCompanies: number;
  companiesScored: number;
  companyFitCount: number;
  companyNoFitCount: number;
  totalUniqueTitles: number;
  titlesScored: number;
  titleFitCount: number;
  titleNoFitCount: number;
  personalEmailDropped: number;
  domainMismatchDropped: number;
  finalQualifiedCount: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

interface LeadRow {
  id: string;
  rowNumber: number;
  email: string | null;
  normalizedEmail: string | null;
  rawFirstName: string | null;
  cleanedFirstName: string | null;
  rawLastName: string | null;
  cleanedLastName: string | null;
  title: string | null;
  rawCompanyName: string | null;
  cleanedCompanyName: string | null;
  companyWebsite: string | null;
  companyIndustry: string | null;
  companyEmployeeCount: string | null;
  companyLocation: string | null;
  linkedin: string | null;
  preprocessStatus: string;
  companyFit: "fit" | "no_fit" | null;
  companyFitReason: string | null;
  titleFit: "fit" | "no_fit" | null;
  titleFitReason: string | null;
  postCheckStatus: string | null;
  finalStatus: string;
}

const ACTIVE_STATUSES = new Set([
  "queued",
  "preprocessing",
  "generating_prompts",
  "company_fit",
  "title_fit",
  "post_checks",
]);

function computeProgress(c: CampaignRecord): {
  percent: number;
  stepIndex: number;
  label: string;
} {
  if (c.status === "completed") return { percent: 100, stepIndex: 5, label: "Qualification complete" };
  if (c.status === "uploading") return { percent: 5, stepIndex: 0, label: "Uploading leads..." };

  const active = c.status === "paused" || c.status === "failed" ? c.resumeStep ?? "preprocessing" : c.status;

  if (active === "queued" || active === "preprocessing") {
    return { percent: 12, stepIndex: 1, label: "Running preprocessing checks..." };
  }
  if (active === "generating_prompts") {
    return { percent: 24, stepIndex: 1, label: "Generating ICP fit prompts..." };
  }
  if (active === "company_fit") {
    const ratio = c.totalUniqueCompanies > 0 ? c.companiesScored / c.totalUniqueCompanies : 0;
    return {
      percent: Math.min(62, Math.round(28 + ratio * 34)),
      stepIndex: 2,
      label: `Evaluating company fit (${c.companiesScored.toLocaleString()} / ${c.totalUniqueCompanies.toLocaleString()} unique companies)...`,
    };
  }
  if (active === "title_fit") {
    const ratio = c.totalUniqueTitles > 0 ? c.titlesScored / c.totalUniqueTitles : 0;
    return {
      percent: Math.min(88, Math.round(64 + ratio * 24)),
      stepIndex: 3,
      label: `Evaluating title fit (${c.titlesScored.toLocaleString()} / ${c.totalUniqueTitles.toLocaleString()} unique titles)...`,
    };
  }
  if (active === "post_checks") {
    return { percent: 94, stepIndex: 4, label: "Running post-fit email & name cleaning checks..." };
  }
  return { percent: 0, stepIndex: 0, label: "Preparing..." };
}

function FitBadge({ value }: { value: "fit" | "no_fit" | null }) {
  if (value === "fit") {
    return (
      <span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-600/15">
        Fit
      </span>
    );
  }
  if (value === "no_fit") {
    return (
      <span className="inline-flex rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-rose-600/15">
        No Fit
      </span>
    );
  }
  return <span className="text-slate-400">—</span>;
}

function LeadFinalBadge({ status }: { status: string }) {
  const labels: Record<string, { label: string; cls: string }> = {
    qualified: { label: "Qualified", cls: "bg-emerald-50 text-emerald-700 ring-emerald-600/20" },
    dropped_blank_email: { label: "Blank Email", cls: "bg-slate-100 text-slate-600 ring-slate-300" },
    dropped_malformed_email: { label: "Malformed Email", cls: "bg-slate-100 text-slate-600 ring-slate-300" },
    dropped_duplicate_email: { label: "Duplicate Email", cls: "bg-slate-100 text-slate-600 ring-slate-300" },
    company_no_fit: { label: "Company No Fit", cls: "bg-rose-50 text-rose-700 ring-rose-600/15" },
    title_no_fit: { label: "Title No Fit", cls: "bg-orange-50 text-orange-700 ring-orange-600/15" },
    dropped_personal_email: { label: "Personal Email", cls: "bg-amber-50 text-amber-700 ring-amber-600/15" },
    dropped_domain_mismatch: { label: "Domain Mismatch", cls: "bg-amber-50 text-amber-700 ring-amber-600/15" },
    preprocessing_passed: { label: "In Pipeline", cls: "bg-blue-50 text-blue-700 ring-blue-600/15" },
    pending: { label: "Pending", cls: "bg-slate-100 text-slate-600 ring-slate-300" },
  };
  const entry = labels[status] ?? { label: status, cls: "bg-slate-100 text-slate-600 ring-slate-300" };
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${entry.cls}`}>
      {entry.label}
    </span>
  );
}

export default function CampaignDetailPage() {
  const params = useParams<{ id: string }>();
  const campaignId = params.id;

  const [campaign, setCampaign] = useState<CampaignRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"overview" | "prompts" | "files" | "leads">("overview");

  // Prompts editor state
  const [companyPrompt, setCompanyPrompt] = useState("");
  const [titlePrompt, setTitlePrompt] = useState("");
  const [savingPrompts, setSavingPrompts] = useState(false);
  const [promptMessage, setPromptMessage] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<"company" | "title" | null>(null);

  // Leads table state
  const [leadsData, setLeadsData] = useState<{
    items: LeadRow[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  }>({ items: [], total: 0, page: 1, pageSize: 50, totalPages: 1 });
  const [leadsLoading, setLeadsLoading] = useState(false);
  const [companyFitFilter, setCompanyFitFilter] = useState("all");
  const [titleFitFilter, setTitleFitFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const [selectedLead, setSelectedLead] = useState<LeadRow | null>(null);

  const workerRunningRef = useRef(false);

  const fetchCampaign = useCallback(async () => {
    try {
      const res = await fetch(`/api/campaigns/${campaignId}`, { cache: "no-store" });
      const data = (await res.json()) as { campaign?: CampaignRecord; error?: string };
      if (!res.ok || !data.campaign) throw new Error(data.error || "Failed to load campaign");
      setCampaign(data.campaign);
      setCompanyPrompt((prev) => prev || data.campaign?.companyFitPrompt || "");
      setTitlePrompt((prev) => prev || data.campaign?.titleFitPrompt || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load campaign");
    } finally {
      setLoading(false);
    }
  }, [campaignId]);

  useEffect(() => {
    void fetchCampaign();
  }, [fetchCampaign]);

  // Background batch driver loop while campaign is in an active status
  useEffect(() => {
    if (!campaign || !ACTIVE_STATUSES.has(campaign.status) || workerRunningRef.current) {
      return;
    }

    let cancelled = false;
    workerRunningRef.current = true;

    async function runLoop() {
      try {
        while (!cancelled) {
          const res = await fetch(`/api/campaigns/${campaignId}/process`, { method: "POST" });
          const data = (await res.json()) as {
            done?: boolean;
            paused?: boolean;
            error?: string;
            campaign?: CampaignRecord;
          };
          if (!res.ok) {
            throw new Error(data.error || "Processing request failed");
          }
          if (data.campaign) {
            setCampaign(data.campaign);
            if (data.campaign.companyFitPrompt) setCompanyPrompt(data.campaign.companyFitPrompt);
            if (data.campaign.titleFitPrompt) setTitlePrompt(data.campaign.titleFitPrompt);
          }
          if (data.done || data.paused || data.error) break;
          if (!data.campaign || !ACTIVE_STATUSES.has(data.campaign.status)) break;
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Processing interrupted");
      } finally {
        workerRunningRef.current = false;
      }
    }

    void runLoop();
    return () => {
      cancelled = true;
    };
  }, [campaign?.status, campaignId]);

  const fetchLeads = useCallback(async () => {
    if (tab !== "leads") return;
    setLeadsLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: "50",
        companyFit: companyFitFilter,
        titleFit: titleFitFilter,
        status: statusFilter,
        search: searchQuery,
      });
      const res = await fetch(`/api/campaigns/${campaignId}/leads?${qs.toString()}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as {
        items: LeadRow[];
        total: number;
        page: number;
        pageSize: number;
        totalPages: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Failed to load leads");
      setLeadsData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load leads");
    } finally {
      setLeadsLoading(false);
    }
  }, [campaignId, tab, page, companyFitFilter, titleFitFilter, statusFilter, searchQuery]);

  useEffect(() => {
    void fetchLeads();
  }, [fetchLeads]);

  async function handleControl(
    action: "pause" | "resume" | "regenerate_prompts" | "rerun",
    scope?: "company_fit" | "title_fit" | "all"
  ) {
    setError(null);
    setPromptMessage(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, scope }),
      });
      const data = (await res.json()) as { campaign?: CampaignRecord; error?: string };
      if (!res.ok || !data.campaign) throw new Error(data.error || "Action failed");
      setCampaign(data.campaign);
      if (data.campaign.companyFitPrompt) setCompanyPrompt(data.campaign.companyFitPrompt);
      if (data.campaign.titleFitPrompt) setTitlePrompt(data.campaign.titleFitPrompt);
      if (action === "regenerate_prompts") {
        setPromptMessage("Prompts regenerated from ICP PDF.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    }
  }

  async function handleSavePrompts() {
    setSavingPrompts(true);
    setPromptMessage(null);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyFitPrompt: companyPrompt,
          titleFitPrompt: titlePrompt,
        }),
      });
      const data = (await res.json()) as { campaign?: CampaignRecord; error?: string };
      if (!res.ok || !data.campaign) throw new Error(data.error || "Failed to save prompts");
      setCampaign(data.campaign);
      setPromptMessage("Prompts saved. Click Re-run Qualification to apply changes to leads.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save prompts");
    } finally {
      setSavingPrompts(false);
    }
  }

  function handleCopy(field: "company" | "title", text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1500);
  }

  const progress = useMemo(() => (campaign ? computeProgress(campaign) : null), [campaign]);

  if (loading) {
    return (
      <AppShell>
        <div className="flex items-center justify-center gap-2 py-24 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading campaign...
        </div>
      </AppShell>
    );
  }

  if (!campaign) {
    return (
      <AppShell>
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-base font-medium text-slate-900">{error || "Campaign not found"}</p>
          <Link href="/" className="mt-4 inline-block text-sm font-medium text-blue-600">
            Return to Campaigns
          </Link>
        </div>
      </AppShell>
    );
  }

  const isProcessing = ACTIVE_STATUSES.has(campaign.status);
  const steps = ["Import", "Clean", "Company Fit", "Title Fit", "Finalize"];

  return (
    <AppShell>
      {/* Top Header */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50"
            title="Back to campaigns"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
                {campaign.name}
              </h1>
              {campaign.status === "completed" ? (
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-600/15">
                  Completed
                </span>
              ) : campaign.status === "paused" ? (
                <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-amber-600/15">
                  Paused
                </span>
              ) : campaign.status === "failed" ? (
                <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-rose-600/15">
                  Interrupted
                </span>
              ) : (
                <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700 ring-1 ring-blue-600/15">
                  Processing
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isProcessing && (
            <button
              type="button"
              onClick={() => handleControl("pause")}
              disabled={campaign.stopRequested}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-sm font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-60"
            >
              <Pause className="h-4 w-4" />
              {campaign.stopRequested ? "Stopping after batch..." : "Stop / Pause"}
            </button>
          )}
          {(campaign.status === "paused" || campaign.status === "failed") && (
            <button
              type="button"
              onClick={() => handleControl("resume")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              <Play className="h-4 w-4" />
              {campaign.status === "failed" ? "Recover from Last Batch" : "Resume Processing"}
            </button>
          )}
          <a
            href={`/api/campaigns/${campaign.id}/export?scope=qualified`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </a>
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Processing / Progress View */}
      {campaign.status !== "completed" && progress && (
        <div className="mb-6 rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
          {/* Stepper */}
          <div className="mb-6 grid grid-cols-5 gap-2">
            {steps.map((stepLabel, idx) => {
              const done = idx < progress.stepIndex;
              const current = idx === progress.stepIndex;
              return (
                <div key={stepLabel} className="flex flex-col items-center text-center">
                  <div
                    className={`flex h-7 w-7 items-center justify-center rounded-full border-2 text-xs font-semibold ${
                      done
                        ? "border-blue-600 bg-blue-600 text-white"
                        : current
                          ? "border-blue-600 bg-white text-blue-600"
                          : "border-slate-200 bg-white text-slate-400"
                    }`}
                  >
                    {done ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                  </div>
                  <span
                    className={`mt-1.5 text-xs font-medium ${
                      done || current ? "text-slate-900" : "text-slate-400"
                    }`}
                  >
                    {stepLabel}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="mb-4 rounded-lg border border-slate-100 bg-slate-50/70 p-4">
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="flex items-center gap-2 font-medium text-slate-700">
                {isProcessing && <Loader2 className="h-4 w-4 animate-spin text-blue-600" />}
                {campaign.status === "paused"
                  ? `Paused at ${campaign.resumeStep?.replace("_", " ") ?? "checkpoint"}`
                  : campaign.status === "failed"
                    ? `Interrupted: ${campaign.lastError || "Unknown error"}`
                    : progress.label}
              </span>
              <span className="font-semibold tabular-nums text-slate-800">{progress.percent}%</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-slate-200">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  campaign.status === "failed"
                    ? "bg-rose-500"
                    : campaign.status === "paused"
                      ? "bg-amber-500"
                      : "bg-blue-600"
                }`}
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200 p-3.5">
              <p className="text-xs text-slate-500">Leads Imported</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">
                {campaign.totalImported.toLocaleString()}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 p-3.5">
              <p className="text-xs text-slate-500">After Cleaning</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">
                {campaign.afterCleaning.toLocaleString()}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 p-3.5">
              <p className="text-xs text-slate-500">Companies Scored</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">
                {campaign.companiesScored.toLocaleString()}
                <span className="text-xs font-normal text-slate-400">
                  {" "}
                  / {campaign.totalUniqueCompanies.toLocaleString()}
                </span>
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 p-3.5">
              <p className="text-xs text-slate-500">Titles Scored</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">
                {campaign.titlesScored.toLocaleString()}
                <span className="text-xs font-normal text-slate-400">
                  {" "}
                  / {campaign.totalUniqueTitles.toLocaleString()}
                </span>
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="mb-6 flex border-b border-slate-200">
        {(
          [
            { id: "overview", label: "Overview" },
            { id: "prompts", label: "Prompts" },
            { id: "files", label: "Files" },
            { id: "leads", label: "Leads" },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`border-b-2 px-5 py-2.5 text-sm font-medium transition-colors ${
              tab === item.id
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* TAB: OVERVIEW */}
      {tab === "overview" && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">Total Imported</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
                {campaign.totalImported.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">After Cleaning</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
                {campaign.afterCleaning.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">Company Fit</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
                {campaign.companyFitCount.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">Title Fit</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
                {campaign.titleFitCount.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">Dropped - Personal Email</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
                {campaign.personalEmailDropped.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">Dropped - Domain Mismatch</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
                {campaign.domainMismatchDropped.toLocaleString()}
              </p>
            </div>
            <div className="col-span-2 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 shadow-xs">
              <p className="text-xs font-medium text-emerald-700">Final Qualified Leads</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-emerald-900">
                {campaign.finalQualifiedCount.toLocaleString()}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <h2 className="mb-4 text-base font-semibold text-slate-900">Processing Breakdown</h2>
            <div className="divide-y divide-slate-100 text-sm">
              {[
                ["Total imported leads", campaign.totalImported],
                ["Blank emails (dropped)", campaign.blankEmailDropped],
                ["Malformed emails (dropped)", campaign.malformedEmailDropped],
                ["Duplicate emails (dropped)", campaign.duplicateEmailDropped],
                ["Remaining after preprocessing", campaign.afterCleaning],
                ["Company fit", campaign.companyFitCount],
                ["Company no fit", campaign.companyNoFitCount],
                ["Title fit", campaign.titleFitCount],
                ["Title no fit", campaign.titleNoFitCount],
                ["Personal email addresses (dropped)", campaign.personalEmailDropped],
                ["Email domain mismatches (dropped)", campaign.domainMismatchDropped],
                ["Final qualified leads", campaign.finalQualifiedCount],
              ].map(([label, val]) => (
                <div key={String(label)} className="flex items-center justify-between py-2.5">
                  <span className="text-slate-600">{label}</span>
                  <span className="font-semibold tabular-nums text-slate-900">
                    {Number(val).toLocaleString()}
                  </span>
                </div>
              ))}
              {campaign.parseErrorCount > 0 && (
                <div className="flex items-center justify-between py-2.5 text-amber-700">
                  <span>CSV row parse errors (skipped during import)</span>
                  <span className="font-semibold tabular-nums">
                    {campaign.parseErrorCount.toLocaleString()}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB: PROMPTS */}
      {tab === "prompts" && (
        <div className="space-y-5">
          {promptMessage && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
              {promptMessage}
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Company-Fit Prompt</h2>
                <p className="text-xs text-slate-500">
                  Auto-generated from your ICP PDF. Edit instructions and re-run to adjust company scoring.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleCopy("company", companyPrompt)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                {copiedField === "company" ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedField === "company" ? "Copied" : "Copy"}
              </button>
            </div>
            <textarea
              rows={8}
              value={companyPrompt}
              onChange={(e) => setCompanyPrompt(e.target.value)}
              placeholder="Company-fit prompt will appear here once generated from your ICP..."
              className="w-full rounded-lg border border-slate-300 bg-slate-50/40 p-3.5 text-sm leading-relaxed text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Title-Fit Prompt</h2>
                <p className="text-xs text-slate-500">
                  Evaluates decision-maker job titles on leads whose companies passed Company Fit.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleCopy("title", titlePrompt)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                {copiedField === "title" ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedField === "title" ? "Copied" : "Copy"}
              </button>
            </div>
            <textarea
              rows={7}
              value={titlePrompt}
              onChange={(e) => setTitlePrompt(e.target.value)}
              placeholder="Title-fit prompt will appear here once generated from your ICP..."
              className="w-full rounded-lg border border-slate-300 bg-slate-50/40 p-3.5 text-sm leading-relaxed text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <button
              type="button"
              onClick={() => handleControl("regenerate_prompts")}
              disabled={isProcessing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4 text-blue-600" />
              Regenerate from ICP
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSavePrompts}
                disabled={savingPrompts}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {savingPrompts ? "Saving..." : "Save Prompts"}
              </button>
              <button
                type="button"
                onClick={() => handleControl("rerun", "title_fit")}
                disabled={isProcessing || campaign.companyFitCount === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50"
              >
                <RefreshCw className="h-4 w-4" />
                Re-run Title Fit
              </button>
              <button
                type="button"
                onClick={() => handleControl("rerun", "company_fit")}
                disabled={isProcessing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <RotateCcw className="h-4 w-4" />
                Re-run Full Scoring
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB: FILES */}
      {tab === "files" && (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Leads CSV</p>
              <p className="mt-1 text-base font-semibold text-slate-900">
                {campaign.csvFilename || "leads.csv"}
              </p>
              <p className="mt-1 text-sm text-slate-600">
                {campaign.totalImported.toLocaleString()} rows imported
                {campaign.parseErrorCount > 0 && ` • ${campaign.parseErrorCount} parse errors skipped`}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-400">ICP PDF</p>
              <p className="mt-1 text-base font-semibold text-slate-900">
                {campaign.icpFilename || "icp.pdf"}
              </p>
              <p className="mt-1 text-sm text-slate-600">
                {(campaign.icpText?.length ?? 0).toLocaleString()} characters extracted
              </p>
            </div>
          </div>

          {campaign.parseErrorCount > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
              <h3 className="text-sm font-semibold text-amber-900">
                CSV Import Parse Errors ({campaign.parseErrorCount})
              </h3>
              <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs text-amber-800">
                {campaign.parseErrors.map((err, idx) => (
                  <li key={idx}>
                    Row {err.row}: {err.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="mb-3 text-sm font-semibold text-slate-900">Extracted ICP Text</h3>
            <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-4 font-sans text-xs leading-relaxed text-slate-700">
              {campaign.icpText || "No ICP text available."}
            </pre>
          </div>
        </div>
      )}

      {/* TAB: LEADS */}
      {tab === "leads" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={companyFitFilter}
                onChange={(e) => {
                  setCompanyFitFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
              >
                <option value="all">Company Fit: All</option>
                <option value="fit">Company Fit: Fit</option>
                <option value="no_fit">Company Fit: No Fit</option>
              </select>

              <select
                value={titleFitFilter}
                onChange={(e) => {
                  setTitleFitFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
              >
                <option value="all">Title Fit: All</option>
                <option value="fit">Title Fit: Fit</option>
                <option value="no_fit">Title Fit: No Fit</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
              >
                <option value="all">Status: All</option>
                <option value="qualified">Qualified</option>
                <option value="company_no_fit">Company No Fit</option>
                <option value="title_no_fit">Title No Fit</option>
                <option value="dropped_personal_email">Dropped: Personal Email</option>
                <option value="dropped_domain_mismatch">Dropped: Domain Mismatch</option>
                <option value="dropped_blank_email">Dropped: Blank Email</option>
                <option value="dropped_malformed_email">Dropped: Malformed Email</option>
                <option value="dropped_duplicate_email">Dropped: Duplicate Email</option>
              </select>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setSearchQuery(searchInput);
                  setPage(1);
                }}
                className="relative"
              >
                <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => {
                    setSearchInput(e.target.value);
                    if (e.target.value === "") {
                      setSearchQuery("");
                      setPage(1);
                    }
                  }}
                  placeholder="Search email, name, company..."
                  className="w-56 rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                />
              </form>
            </div>

            <div className="flex items-center gap-2">
              <a
                href={`/api/campaigns/${campaign.id}/export?scope=qualified`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-blue-700"
              >
                <Download className="h-4 w-4" />
                Export Qualified CSV
              </a>
              <a
                href={`/api/campaigns/${campaign.id}/export?scope=all`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Export All
              </a>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            {leadsLoading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading leads...
              </div>
            ) : leadsData.items.length === 0 ? (
              <div className="py-16 text-center text-sm text-slate-500">
                No leads match the current filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Email</th>
                      <th className="px-4 py-3">First Name</th>
                      <th className="px-4 py-3">Title</th>
                      <th className="px-4 py-3">Company</th>
                      <th className="px-4 py-3">Company Fit</th>
                      <th className="px-4 py-3">Title Fit</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {leadsData.items.map((lead) => (
                      <tr
                        key={lead.id}
                        onClick={() => setSelectedLead(lead)}
                        className="cursor-pointer transition-colors hover:bg-slate-50"
                      >
                        <td className="max-w-[220px] truncate px-4 py-3 font-medium text-slate-800">
                          {lead.normalizedEmail || lead.email || <span className="text-slate-400">(blank)</span>}
                        </td>
                        <td className="px-4 py-3 text-slate-700">
                          {lead.cleanedFirstName || lead.rawFirstName || "—"}
                        </td>
                        <td className="max-w-[200px] truncate px-4 py-3 text-slate-600">
                          {lead.title || "—"}
                        </td>
                        <td className="max-w-[180px] truncate px-4 py-3 text-slate-700">
                          {lead.cleanedCompanyName || lead.rawCompanyName || "—"}
                        </td>
                        <td className="px-4 py-3">
                          <FitBadge value={lead.companyFit} />
                        </td>
                        <td className="px-4 py-3">
                          <FitBadge value={lead.titleFit} />
                        </td>
                        <td className="px-4 py-3">
                          <LeadFinalBadge status={lead.finalStatus} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/50 px-4 py-3 text-xs text-slate-600">
              <span>
                {leadsData.total === 0
                  ? "0 results"
                  : `${((leadsData.page - 1) * leadsData.pageSize + 1).toLocaleString()}–${Math.min(
                      leadsData.page * leadsData.pageSize,
                      leadsData.total
                    ).toLocaleString()} of ${leadsData.total.toLocaleString()}`}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  Prev
                </button>
                <span className="px-2 tabular-nums">
                  Page {leadsData.page} of {leadsData.totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= leadsData.totalPages}
                  onClick={() => setPage((p) => Math.min(leadsData.totalPages, p + 1))}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Lead Inspector Modal */}
      {selectedLead && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => setSelectedLead(null)}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  {selectedLead.cleanedFirstName || selectedLead.rawFirstName}{" "}
                  {selectedLead.cleanedLastName || selectedLead.rawLastName}
                </h3>
                <p className="text-sm text-slate-500">{selectedLead.title || "No job title"}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLead(null)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3">
                <div>
                  <p className="text-xs text-slate-400">Email</p>
                  <p className="font-medium text-slate-800">{selectedLead.normalizedEmail || "—"}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-400">Status</p>
                  <div className="mt-0.5">
                    <LeadFinalBadge status={selectedLead.finalStatus} />
                  </div>
                </div>
                <div>
                  <p className="text-xs text-slate-400">Cleaned First Name</p>
                  <p className="text-slate-800">
                    {selectedLead.cleanedFirstName || "—"}{" "}
                    {selectedLead.rawFirstName !== selectedLead.cleanedFirstName && (
                      <span className="text-xs text-slate-400">
                        (was: {selectedLead.rawFirstName})
                      </span>
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-400">Cleaned Company</p>
                  <p className="text-slate-800">
                    {selectedLead.cleanedCompanyName || "—"}{" "}
                    {selectedLead.rawCompanyName !== selectedLead.cleanedCompanyName && (
                      <span className="text-xs text-slate-400">
                        (was: {selectedLead.rawCompanyName})
                      </span>
                    )}
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-800">Company Fit</span>
                  <FitBadge value={selectedLead.companyFit} />
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  {selectedLead.companyFitReason || "Not evaluated"}
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-800">Title Fit</span>
                  <FitBadge value={selectedLead.titleFit} />
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  {selectedLead.titleFitReason || "Not evaluated"}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
