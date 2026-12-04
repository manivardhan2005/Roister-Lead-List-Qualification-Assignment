import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Papa from "papaparse";
import { extractTextFromPdf } from "../src/lib/pdf";
import { mapCsvRowToLead } from "../src/lib/csv-mapper";
import {
  isBlankEmail,
  isEmailDomainMatch,
  isPersonalEmailDrop,
  isValidEmail,
} from "../src/lib/cleaning";

const FIXTURES_DIR = fileURLToPath(new URL("./fixtures", import.meta.url));

describe("ICP PDF extraction", () => {
  it("extracts readable text from fixture icp.pdf", async () => {
    const icpPath = path.join(FIXTURES_DIR, "icp.pdf");
    assert.equal(fs.existsSync(icpPath), true, "Expected fixture tests/fixtures/icp.pdf to exist");
    const text = await extractTextFromPdf(fs.readFileSync(icpPath));
    assert.ok(text.includes("Roister"));
    assert.ok(text.includes("Market Research & Consulting Firms"));
    assert.ok(text.includes("Chief Marketing Officer"));
  });
});

describe("CSV row mapper", () => {
  it("handles BOM headers and normalizes lead fields", () => {
    const lead = mapCsvRowToLead(
      {
        "\uFEFFFirst Name": "Dr. Mary Ann",
        "Last Name": "Smith",
        Title: "Director of Sales",
        Email: "  MARY@ACME.IO ",
        "Company Name": "Acme, Inc.",
        "Company Website": "https://www.acme.com/about",
      },
      2
    );
    assert.equal(lead.cleanedFirstName, "Mary");
    assert.equal(lead.cleanedCompanyName, "Acme");
    assert.equal(lead.normalizedEmail, "mary@acme.io");
    assert.equal(lead.companyDomain, "acme.com");
    assert.ok(path.basename(lead.companyWebsite) === "about");
  });

  it("processes fixture sample_leads.csv edge cases cleanly", () => {
    const csvPath = path.join(FIXTURES_DIR, "sample_leads.csv");
    assert.equal(
      fs.existsSync(csvPath),
      true,
      "Expected fixture tests/fixtures/sample_leads.csv to exist"
    );

    const csv = fs.readFileSync(csvPath, "utf8").replace(/^\uFEFF/, "");
    const parsed = Papa.parse<Record<string, string>>(csv, {
      header: true,
      skipEmptyLines: "greedy",
    });
    const seen = new Set<string>();
    let blank = 0;
    let malformed = 0;
    let dup = 0;
    let personal = 0;
    let mismatch = 0;
    let kept = 0;

    for (let i = 0; i < parsed.data.length; i++) {
      const lead = mapCsvRowToLead(parsed.data[i], i + 2);
      if (isBlankEmail(lead.email)) {
        blank++;
        continue;
      }
      if (!isValidEmail(lead.email)) {
        malformed++;
        continue;
      }
      if (seen.has(lead.normalizedEmail)) {
        dup++;
        continue;
      }
      seen.add(lead.normalizedEmail);
      if (isPersonalEmailDrop(lead.normalizedEmail, lead.companyWebsite, lead.rawCompanyName)) {
        personal++;
        continue;
      }
      if (
        !isEmailDomainMatch(
          lead.normalizedEmail,
          lead.companyWebsite,
          lead.rawCompanyName,
          lead.companySocialHandles
        )
      ) {
        mismatch++;
        continue;
      }
      kept++;
    }

    assert.equal(parsed.data.length, 337);
    assert.ok(blank > 0);
    assert.equal(malformed, 6);
    assert.equal(dup, 7);
    assert.equal(personal, 3);
    assert.ok(mismatch >= 3);
    assert.ok(kept > 180);
  });
});
