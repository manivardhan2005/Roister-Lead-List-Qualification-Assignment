# roister — Lead List Qualification

A scalable full-stack web application built with **Next.js (TypeScript)**, **Node.js**, and **PostgreSQL (Neon)** to clean, qualify, and export outbound B2B lead lists against an Ideal Customer Profile (ICP) PDF.

## Features

- **Campaign Management**: Create campaigns by uploading a leads CSV (up to 30,000+ rows) and an ICP PDF document.
- **Resilient CSV Ingestion**: Client-side chunked streaming parser handles UTF-8 BOMs, multiline quoted fields, and malformed rows (recording parse errors without halting import), uploading compact batches to PostgreSQL.
- **Automated Preprocessing**: Drops blank emails, malformed emails, and case-insensitive duplicate emails across the entire campaign using indexed window queries.
- **Editable ICP Prompt Generation**: Extracts text from the uploaded ICP PDF and auto-generates editable **Company-Fit** and **Title-Fit** prompts.
- **Two-Stage LLM Qualification**:
  - **Company Fit**: Evaluates unique deduplicated companies against the ICP & Company-Fit prompt; only leads from `fit` companies proceed.
  - **Title Fit**: Evaluates unique deduplicated job titles on company-fit leads against the Title-Fit prompt.
- **Post-Fit Data Checks & Cleaning**:
  - Drops public mailbox providers (`gmail.com`, `yahoo.com`, `outlook.com`, `proton.me`, etc.) unless the company's own domain matches that provider.
  - Validates email-to-company domain matching while allowing subdomains, alternate TLDs, and brand variations.
  - Cleans person first names (strips titles like `Dr.`, `Prof.`, `Mr.`, `Mrs.`, `Ms.`, `Miss`, `Sir`, emojis/symbols, and keeps first word if stripped & multi-word) and company names (strips legal suffixes like `Inc`, `LLC`, `Ltd`, `Pte Ltd`, `Co., Ltd.` and marketing headlines).
- **Stop, Resume & Crash Recovery**: Processing runs in checkpointed batches persisted in PostgreSQL. Jobs can be paused and resumed cleanly or recovered from the last completed batch after an interruption.
- **Paginated Inspection & Streaming CSV Export**: Filter leads by Company Fit, Title Fit, final status, or search text, inspect per-lead AI reasoning, and stream-export qualified leads as CSV.

---

## Architecture & Handling Large Datasets

```
Browser (PapaParse Streaming)
  │  512 KB chunks -> compact batches (350 rows, deduped company descriptions)
  ▼
POST /api/campaigns/[id]/leads/batch
  │  PostgreSQL UNNEST bulk insert -> leads + campaign_companies
  ▼
Checkpointed Batch Pipeline (POST /api/campaigns/[id]/process)
  ├─ 1. Preprocessing      (SQL ROW_NUMBER() dedup + blank/malformed filters)
  ├─ 2. Prompt Generation  (ICP PDF text -> editable Company & Title prompts)
  ├─ 3. Company Fit        (Deduplicated campaign_companies scored in parallel batches)
  ├─ 4. Title Fit          (Deduplicated campaign_titles for fit companies only)
  └─ 5. Post-Fit Checks    (Batched domain/personal-email checks + name cleaning)
  ▼
GET /api/campaigns/[id]/export
  └─ Keyset-paginated ReadableStream CSV export (constant memory)
```

### How It Scales to 30,000+ Rows

1. **Streaming Chunked Ingestion**: Large CSVs (e.g., 30,000 rows ≈ 50–60 MB) exceed serverless payload limits if sent in one request. The client streams the CSV in 512 KB chunks via PapaParse, deduplicates repeated `Company Description` payloads within the upload session, and sends compact 350-row batches inserted via PostgreSQL `UNNEST` arrays.
2. **Company & Title Deduplication**: Instead of running an LLM call per lead (30,000 calls), unique companies are normalized into `campaign_companies` and unique job titles into `campaign_titles`. Each unique entity is scored once in batches of 15 companies / 30 titles concurrently and bulk-applied to matching `leads` in SQL—typically reducing LLM calls by **10×–30×**.
3. **Checkpointed Serverless Execution & Recovery**: Each `/process` call executes a bounded batch (~2–8 seconds, avoiding serverless request timeouts) and commits progress to PostgreSQL (`fit_status`, `resume_step`, and campaign metrics). Stopping sets `stop_requested` to pause cleanly at the next batch boundary; resuming or recovering simply picks up the remaining `pending` rows.
4. **Constant-Memory Streaming Export**: Qualified leads are exported via a `ReadableStream` using keyset pagination (`WHERE row_number > last_row LIMIT 2000`), ensuring fast downloads with flat memory usage.

---

## Tech Stack

- **Language**: TypeScript
- **Frontend**: Next.js (App Router), React, Tailwind CSS
- **Backend**: Next.js Route Handlers (Node.js runtime)
- **Database**: PostgreSQL (Neon) + Drizzle ORM
- **LLM**: Configurable Chat Completions API (OpenAI, Google Gemini, Groq, OpenRouter, or custom OpenAI-compatible endpoint)

---

## Local Setup Instructions

### 1. Clone & Install Dependencies

```bash
git clone <your-repo-url>
cd <repo-folder>
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env.local` and fill in your credentials:

```bash
cp .env.example .env.local
```

Required variables:
- `DATABASE_URL`: Your Neon PostgreSQL connection string (`postgresql://...?sslmode=require`)
- `LLM_PROVIDER`: `openai` | `gemini` | `groq` | `openrouter` | `custom`
- `LLM_API_KEY`: API key for your chosen chat model provider (or `OPENAI_API_KEY` / `GEMINI_API_KEY` / `GROQ_API_KEY`)
- `LLM_MODEL` *(optional)*: Override default model (e.g. `gpt-4o-mini`, `gemini-2.5-flash`, `openai/gpt-oss-120b`)

### 3. Push Database Schema (Optional)

The application automatically creates required tables and indexes on first request via `ensureSchema()`, or you can push explicitly with Drizzle Kit:

```bash
npm run db:push
```

### 4. Run Tests & Development Server

```bash
npm test
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Deployment (Vercel)

1. Push the repository to a public GitHub repo.
2. Import the project in Vercel (or deploy via `vercel --prod`).
3. Add `DATABASE_URL`, `LLM_PROVIDER`, `LLM_API_KEY` (and optional `LLM_MODEL`) in Vercel Environment Variables.
4. Deploy!
