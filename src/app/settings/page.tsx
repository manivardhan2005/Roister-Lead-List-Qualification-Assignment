"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, AlertCircle, Loader2, Save } from "lucide-react";
import { AppShell } from "@/components/AppShell";

interface SettingsState {
  companyBatchSize: number;
  titleBatchSize: number;
  concurrency: number;
  model?: string;
}

interface EnvStatus {
  hasDatabaseUrl: boolean;
  configured: boolean;
  provider?: string;
  model?: string;
  error?: string;
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<SettingsState>({
    companyBatchSize: 15,
    titleBatchSize: 30,
    concurrency: 2,
    model: "",
  });
  const [env, setEnv] = useState<EnvStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { settings?: SettingsState; environment?: EnvStatus }) => {
        if (data.settings) {
          setSettings({
            companyBatchSize: data.settings.companyBatchSize ?? 15,
            titleBatchSize: data.settings.titleBatchSize ?? 30,
            concurrency: data.settings.concurrency ?? 2,
            model: data.settings.model ?? "",
          });
        }
        if (data.environment) setEnv(data.environment);
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      if (!res.ok) throw new Error("Failed to save settings");
      setSavedMsg("Pipeline settings saved.");
    } catch (err) {
      setSavedMsg(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Settings</h1>
        <p className="mt-1 text-sm text-slate-500">
          Inspect environment readiness and tune batch processing throughput.
        </p>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-12 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading settings...
        </div>
      ) : (
        <div className="max-w-2xl space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="mb-4 text-base font-semibold text-slate-900">Environment Status</h2>
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">PostgreSQL (Neon)</span>
                {env?.hasDatabaseUrl ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" /> Connected
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-medium text-rose-700">
                    <AlertCircle className="h-4 w-4" /> DATABASE_URL missing
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">LLM Provider</span>
                {env?.configured ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" /> {env.provider} ({env.model})
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-medium text-rose-700">
                    <AlertCircle className="h-4 w-4" /> API key missing
                  </span>
                )}
              </div>
            </div>
          </div>

          <form
            onSubmit={handleSave}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
          >
            <h2 className="text-base font-semibold text-slate-900">Batch Processing Config</h2>
            {savedMsg && (
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
                {savedMsg}
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Companies per LLM Call
                </label>
                <input
                  type="number"
                  min={5}
                  max={30}
                  value={settings.companyBatchSize}
                  onChange={(e) =>
                    setSettings({ ...settings, companyBatchSize: Number(e.target.value) })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Titles per LLM Call
                </label>
                <input
                  type="number"
                  min={10}
                  max={60}
                  value={settings.titleBatchSize}
                  onChange={(e) =>
                    setSettings({ ...settings, titleBatchSize: Number(e.target.value) })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Concurrent Batches
                </label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={settings.concurrency}
                  onChange={(e) =>
                    setSettings({ ...settings, concurrency: Number(e.target.value) })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Model Override (optional)
              </label>
              <input
                type="text"
                value={settings.model ?? ""}
                onChange={(e) => setSettings({ ...settings, model: e.target.value })}
                placeholder="Leave blank to use default model from environment"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {saving ? "Saving..." : "Save Settings"}
              </button>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
