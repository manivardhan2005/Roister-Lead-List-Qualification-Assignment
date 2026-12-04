export type FitDecision = "fit" | "no_fit";
export type FitOutcomeStatus = FitDecision | "error";

export interface CompanyScoreInput {
  companyKey: string;
  companyName: string;
  companyWebsite: string | null;
  companyIndustry: string | null;
  companyIndustryTags: string | null;
  companyEmployeeCount: string | null;
  companySize: string | null;
  companyLocation: string | null;
  companyCountry: string | null;
  companyDescription: string | null;
  companyProducts: string | null;
}

export interface TitleScoreInput {
  titleKey: string;
  title: string;
  seniority: string | null;
  department: string | null;
}

export interface FitScoreResult {
  key: string;
  fit: FitOutcomeStatus;
  reason: string;
}

export interface BatchScoreResponse {
  results: FitScoreResult[];
  unresolvedKeys: string[];
}

export type LlmProvider = "openai" | "gemini" | "groq" | "openrouter" | "custom";

export interface LlmConfig {
  provider: LlmProvider;
  apiKey: string;
  model: string;
  baseUrl: string;
}

export type JsonCompletionFn = (
  systemPrompt: string,
  userPrompt: string,
  overrideModel?: string
) => Promise<unknown>;

const DEFAULT_MODELS: Record<LlmProvider, string> = {
  openai: "gpt-4o-mini",
  gemini: "gemini-2.5-flash",
  groq: "openai/gpt-oss-120b",
  openrouter: "openai/gpt-4o-mini",
  custom: "gpt-4o-mini",
};

const DEFAULT_BASE_URLS: Record<LlmProvider, string> = {
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  custom: "https://api.openai.com/v1",
};

export function resolveLlmConfig(overrideModel?: string): LlmConfig {
  const explicitProvider = process.env.LLM_PROVIDER?.toLowerCase() as LlmProvider | undefined;

  let provider: LlmProvider = explicitProvider || "openai";
  let apiKey = process.env.LLM_API_KEY ?? "";

  if (!apiKey) {
    if (process.env.OPENAI_API_KEY) {
      provider = explicitProvider || "openai";
      apiKey = process.env.OPENAI_API_KEY;
    } else if (process.env.GEMINI_API_KEY) {
      provider = explicitProvider || "gemini";
      apiKey = process.env.GEMINI_API_KEY;
    } else if (process.env.GROQ_API_KEY) {
      provider = explicitProvider || "groq";
      apiKey = process.env.GROQ_API_KEY;
    } else if (process.env.OPENROUTER_API_KEY) {
      provider = explicitProvider || "openrouter";
      apiKey = process.env.OPENROUTER_API_KEY;
    }
  }

  if (!apiKey) {
    throw new Error(
      "LLM API key is missing. Set LLM_API_KEY (or OPENAI_API_KEY / GEMINI_API_KEY / GROQ_API_KEY) in environment variables."
    );
  }

  const model = overrideModel?.trim() || process.env.LLM_MODEL?.trim() || DEFAULT_MODELS[provider];
  const baseUrl = (process.env.LLM_BASE_URL?.trim() || DEFAULT_BASE_URLS[provider]).replace(/\/+$/, "");

  return { provider, apiKey, model, baseUrl };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error("LLM did not return valid JSON.");
  }
}

export async function callChatCompletionJson(
  systemPrompt: string,
  userPrompt: string,
  overrideModel?: string
): Promise<unknown> {
  const config = resolveLlmConfig(overrideModel);
  const url = `${config.baseUrl}/chat/completions`;

  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          temperature: 0.1,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
      });

      if (response.status === 429 || response.status >= 500) {
        const bodyText = await response.text();
        lastError = new Error(`LLM API ${response.status}: ${bodyText.slice(0, 300)}`);
        let waitMs = 1000 * Math.pow(2, attempt);
        if (response.status === 429) {
          const retryAfterHdr = Number(response.headers.get("retry-after"));
          const retryBodyMatch = bodyText.match(/try again in\s+([\d.]+)s/i);
          const hintedSec = Number.isFinite(retryAfterHdr) && retryAfterHdr > 0
            ? retryAfterHdr
            : retryBodyMatch
              ? Number(retryBodyMatch[1])
              : 0;
          if (hintedSec > 0) {
            waitMs = Math.min(Math.ceil(hintedSec * 1000) + 600, 38000);
          }
        }
        await sleep(waitMs);
        continue;
      }

      if (!response.ok) {
        const bodyText = await response.text();
        if (
          response.status === 400 &&
          (bodyText.includes("response_format") || bodyText.includes("json_validate_failed"))
        ) {
          const fallbackRes = await fetch(url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${config.apiKey}`,
            },
            body: JSON.stringify({
              model: config.model,
              temperature: 0.1,
              messages: [
                { role: "system", content: `${systemPrompt}\nRespond strictly with valid JSON only.` },
                { role: "user", content: userPrompt },
              ],
            }),
          });
          if (fallbackRes.status === 429 || fallbackRes.status >= 500) {
            const fbErrText = await fallbackRes.text();
            lastError = new Error(`LLM API ${fallbackRes.status}: ${fbErrText.slice(0, 300)}`);
            await sleep(2000 * (attempt + 1));
            continue;
          }
          if (!fallbackRes.ok) {
            throw new Error(`LLM API ${fallbackRes.status}: ${(await fallbackRes.text()).slice(0, 300)}`);
          }
          const fallbackJson = (await fallbackRes.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const content = fallbackJson.choices?.[0]?.message?.content ?? "";
          return extractJsonObject(content);
        }
        throw new Error(`LLM API ${response.status}: ${bodyText.slice(0, 300)}`);
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content ?? "";
      return extractJsonObject(content);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < 3) {
        await sleep(750 * Math.pow(2, attempt));
      }
    }
  }

  throw lastError ?? new Error("LLM request failed after retries.");
}

export async function generateQualificationPrompts(
  icpText: string,
  overrideModel?: string
): Promise<{ companyFitPrompt: string; titleFitPrompt: string }> {
  const systemPrompt =
    "You are an expert B2B outbound sales strategist. Given an Ideal Customer Profile (ICP) document, produce two clear, actionable evaluation prompts in JSON format.";

  const userPrompt = `Analyze the following Ideal Customer Profile (ICP) document and generate concise, actionable scoring prompts:
1. "companyFitPrompt": Concise criteria (under 180 words) for classifying a company as "fit" or "no_fit": target segments/industries, employee headcount ranges, target locations, positive fit signals, and disqualifying signals.
2. "titleFitPrompt": Concise criteria (under 150 words) for classifying a contact's job title as "fit" or "no_fit": primary buyer titles, secondary buyer titles, relevant departments/seniority, and clear non-fit roles.

Return strict JSON:
{
  "companyFitPrompt": "...",
  "titleFitPrompt": "..."
}

ICP Document:
${icpText.slice(0, 12000)}`;

  const parsed = (await callChatCompletionJson(systemPrompt, userPrompt, overrideModel)) as {
    companyFitPrompt?: string;
    titleFitPrompt?: string;
  };

  if (!parsed.companyFitPrompt || !parsed.titleFitPrompt) {
    throw new Error("Failed to generate company-fit and title-fit prompts from ICP.");
  }

  return {
    companyFitPrompt: parsed.companyFitPrompt.trim(),
    titleFitPrompt: parsed.titleFitPrompt.trim(),
  };
}

function parseStrictFitDecision(rawFit: unknown): FitDecision | null {
  const normalized = String(rawFit ?? "")
    .toLowerCase()
    .trim();
  if (normalized === "fit" || normalized === "no_fit") {
    return normalized;
  }
  return null;
}

/**
 * Evaluates a batch of records with automatic targeted retries for any keys
 * omitted or given invalid decisions by the LLM. Unresolved keys after retries
 * are marked as "error" rather than silently rejected as "no_fit".
 */
async function evaluateBatchWithRetries<TInput>(params: {
  items: TInput[];
  getKey: (item: TInput) => string;
  buildPrompts: (subset: TInput[], isRetry: boolean) => { systemPrompt: string; userPrompt: string };
  defaultFitReason: (fit: FitDecision) => string;
  maxMissingRetries?: number;
  overrideModel?: string;
  completionFn?: JsonCompletionFn;
}): Promise<BatchScoreResponse> {
  const {
    items,
    getKey,
    buildPrompts,
    defaultFitReason,
    maxMissingRetries = 2,
    overrideModel,
    completionFn = callChatCompletionJson,
  } = params;

  if (items.length === 0) {
    return { results: [], unresolvedKeys: [] };
  }

  const resolved = new Map<string, FitScoreResult>();
  let remaining = items;

  for (let attempt = 0; attempt <= maxMissingRetries && remaining.length > 0; attempt++) {
    const isRetry = attempt > 0;
    const { systemPrompt, userPrompt } = buildPrompts(remaining, isRetry);

    let parsed: { results?: Array<{ key?: string; fit?: unknown; reason?: string }> } | null = null;
    try {
      parsed = (await completionFn(systemPrompt, userPrompt, overrideModel)) as {
        results?: Array<{ key?: string; fit?: unknown; reason?: string }>;
      };
    } catch (err) {
      // If a retry call fails outright and we already resolved nothing, propagate error
      if (attempt === 0 && resolved.size === 0) {
        throw err;
      }
      break;
    }

    const expectedKeys = new Set(remaining.map(getKey));
    for (const item of parsed?.results ?? []) {
      if (!item.key || !expectedKeys.has(item.key)) continue;
      const decision = parseStrictFitDecision(item.fit);
      if (!decision) continue;
      resolved.set(item.key, {
        key: item.key,
        fit: decision,
        reason: (item.reason ?? "").trim() || defaultFitReason(decision),
      });
    }

    remaining = remaining.filter((item) => !resolved.has(getKey(item)));
  }

  const unresolvedKeys = remaining.map(getKey);
  const results: FitScoreResult[] = items.map(
    (item) =>
      resolved.get(getKey(item)) ?? {
        key: getKey(item),
        fit: "error",
        reason: "LLM returned an incomplete response for this record after retries.",
      }
  );

  return { results, unresolvedKeys };
}

export async function scoreCompanyBatch(
  companies: CompanyScoreInput[],
  companyFitPrompt: string,
  icpText?: string | null,
  overrideModel?: string,
  completionFn: JsonCompletionFn = callChatCompletionJson
): Promise<BatchScoreResponse> {
  // Only include raw ICP excerpt if companyFitPrompt is absent/minimal; avoids redundant tokens per batch
  const icpContext =
    !companyFitPrompt.trim() && icpText ? `\nICP Reference:\n${icpText.slice(0, 1800)}\n` : "";

  return evaluateBatchWithRetries({
    items: companies,
    getKey: (c) => c.companyKey,
    overrideModel,
    completionFn,
    defaultFitReason: (fit) =>
      fit === "fit" ? "Matches ICP company criteria." : "Does not match ICP company criteria.",
    buildPrompts: (subset, isRetry) => {
      const compactCompanies = subset.map((c) => {
        const entry: Record<string, string> = {
          key: c.companyKey,
          name: c.companyName,
        };
        if (c.companyIndustry) entry.industry = c.companyIndustry;
        if (c.companyIndustryTags) entry.tags = c.companyIndustryTags.slice(0, 140);
        if (c.companyEmployeeCount) entry.employees = c.companyEmployeeCount;
        if (c.companySize) entry.exactSize = c.companySize;
        if (c.companyLocation || c.companyCountry) {
          entry.location = c.companyCountry || c.companyLocation || "";
        }
        if (c.companyProducts) entry.products = c.companyProducts.slice(0, 140);
        if (c.companyDescription) entry.desc = c.companyDescription.slice(0, 260);
        return entry;
      });

      const retryNote = isRetry
        ? `\nIMPORTANT: Your previous response omitted some keys. Return a result with fit "fit" or "no_fit" for EVERY ONE of these ${compactCompanies.length} keys.\n`
        : "";

      return {
        systemPrompt: `Evaluate B2B companies against the ICP criteria. Classify each strictly as "fit" or "no_fit" (pay close attention to headcount ranges, industry/segment, location, and disqualifying signals). Return valid JSON with a "results" array containing an entry for EVERY input key.`,
        userPrompt: `Company-Fit Criteria:
${companyFitPrompt}
${icpContext}${retryNote}
Return JSON: {"results":[{"key":"<exact key>","fit":"fit"|"no_fit","reason":"<5-12 word reason>"}]}

Companies (${compactCompanies.length}):
${JSON.stringify(compactCompanies)}`,
      };
    },
  });
}

export async function scoreTitleBatch(
  titles: TitleScoreInput[],
  titleFitPrompt: string,
  icpText?: string | null,
  overrideModel?: string,
  completionFn: JsonCompletionFn = callChatCompletionJson
): Promise<BatchScoreResponse> {
  const icpContext =
    !titleFitPrompt.trim() && icpText ? `\nICP Reference:\n${icpText.slice(0, 1400)}\n` : "";

  return evaluateBatchWithRetries({
    items: titles,
    getKey: (t) => t.titleKey,
    overrideModel,
    completionFn,
    defaultFitReason: (fit) =>
      fit === "fit" ? "Matches target decision-maker title." : "Does not match target buyer titles.",
    buildPrompts: (subset, isRetry) => {
      const compactTitles = subset.map((t) => {
        const entry: Record<string, string> = {
          key: t.titleKey,
          title: t.title,
        };
        if (t.seniority) entry.seniority = t.seniority;
        if (t.department) entry.dept = t.department;
        return entry;
      });

      const retryNote = isRetry
        ? `\nIMPORTANT: Your previous response omitted some keys. Return a result with fit "fit" or "no_fit" for EVERY ONE of these ${compactTitles.length} keys.\n`
        : "";

      return {
        systemPrompt: `Evaluate B2B contact job titles against the ICP decision-maker criteria. Classify each strictly as "fit" or "no_fit". Return valid JSON with a "results" array containing an entry for EVERY input key.`,
        userPrompt: `Title-Fit Criteria:
${titleFitPrompt}
${icpContext}${retryNote}
Return JSON: {"results":[{"key":"<exact key>","fit":"fit"|"no_fit","reason":"<5-12 word reason>"}]}

Job Titles (${compactTitles.length}):
${JSON.stringify(compactTitles)}`,
      };
    },
  });
}
