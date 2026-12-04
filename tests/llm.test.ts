import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  scoreCompanyBatch,
  scoreTitleBatch,
  type CompanyScoreInput,
  type TitleScoreInput,
} from "../src/lib/llm";

const sampleCompanies: CompanyScoreInput[] = [
  {
    companyKey: "acme.com::acme",
    companyName: "Acme Corp",
    companyWebsite: "https://acme.com",
    companyIndustry: "Software",
    companyIndustryTags: null,
    companyEmployeeCount: "51-200",
    companySize: "120",
    companyLocation: "New York, NY",
    companyCountry: "United States",
    companyDescription: "B2B SaaS platform",
    companyProducts: null,
  },
  {
    companyKey: "northwind.com::northwind",
    companyName: "Northwind",
    companyWebsite: "https://northwind.com",
    companyIndustry: "Consulting",
    companyIndustryTags: null,
    companyEmployeeCount: "51-200",
    companySize: "80",
    companyLocation: "London, UK",
    companyCountry: "United Kingdom",
    companyDescription: "Market research firm",
    companyProducts: null,
  },
];

const sampleTitles: TitleScoreInput[] = [
  {
    titleKey: "chief marketing officer",
    title: "Chief Marketing Officer",
    seniority: "c_suite",
    department: "marketing",
  },
  {
    titleKey: "office manager",
    title: "Office Manager",
    seniority: "manager",
    department: "operations",
  },
];

describe("LLM incomplete response handling", () => {
  it("retries only missing or invalid company keys and resolves them without rejecting", async () => {
    let calls = 0;
    const mockCompletion = async (_sys: string, user: string) => {
      calls++;
      if (calls === 1) {
        // Omit northwind.com::northwind and return invalid fit value? Only return acme
        assert.ok(user.includes("acme.com::acme"));
        assert.ok(user.includes("northwind.com::northwind"));
        return {
          results: [{ key: "acme.com::acme", fit: "fit", reason: "Target B2B SaaS." }],
        };
      }
      // Second call must ask ONLY for the missing company
      assert.ok(!user.includes("acme.com::acme"));
      assert.ok(user.includes("northwind.com::northwind"));
      return {
        results: [{ key: "northwind.com::northwind", fit: "fit", reason: "Target consulting firm." }],
      };
    };

    const res = await scoreCompanyBatch(sampleCompanies, "Score fit", null, undefined, mockCompletion);
    assert.equal(calls, 2);
    assert.deepEqual(res.unresolvedKeys, []);
    assert.equal(res.results[0].fit, "fit");
    assert.equal(res.results[1].fit, "fit");
  });

  it("marks permanently omitted or invalid records as error instead of no_fit", async () => {
    let calls = 0;
    const mockCompletion = async () => {
      calls++;
      // Always omit office manager and return invalid decision "maybe" on first attempt
      return {
        results: [
          { key: "chief marketing officer", fit: "fit", reason: "Primary buyer title." },
          { key: "office manager", fit: "maybe", reason: "Uncertain." },
        ],
      };
    };

    const res = await scoreTitleBatch(sampleTitles, "Score titles", null, undefined, mockCompletion);
    assert.equal(calls, 3); // 1 initial + 2 retries
    assert.deepEqual(res.unresolvedKeys, ["office manager"]);
    assert.equal(res.results[0].fit, "fit");
    assert.equal(res.results[1].fit, "error");
  });
});
