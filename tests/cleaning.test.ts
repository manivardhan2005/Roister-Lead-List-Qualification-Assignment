import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cleanCompanyName,
  cleanFirstName,
  isBlankEmail,
  isEmailDomainMatch,
  isPersonalEmailDrop,
  isValidEmail,
} from "../src/lib/cleaning";

describe("email preprocessing checks", () => {
  it("detects blank and malformed emails", () => {
    assert.equal(isBlankEmail(""), true);
    assert.equal(isBlankEmail("   "), true);
    assert.equal(isBlankEmail("a@acme.com"), false);

    assert.equal(isValidEmail("not-an-email"), false);
    assert.equal(isValidEmail("a@b"), false);
    assert.equal(isValidEmail("b@b"), false);
    assert.equal(isValidEmail("  john@acme.com "), true);
    assert.equal(isValidEmail("pat@acme.io"), true);
  });
});

describe("post-fit email checks", () => {
  it("drops personal mailbox providers unless company domain matches provider", () => {
    assert.equal(isPersonalEmailDrop("jane@gmail.com", "https://acme.com", "Acme Inc"), true);
    assert.equal(isPersonalEmailDrop("jamie@gmail.com", "https://gmail.com", "Gmail"), false);
    assert.equal(isPersonalEmailDrop("john@acme.com", "https://acme.com", "Acme Inc"), false);
    assert.equal(isPersonalEmailDrop("user@proton.me", "https://other.io", "Other"), true);
  });

  it("matches valid company email variations", () => {
    assert.equal(isEmailDomainMatch("john@acme.com", "https://acme.com", "Acme Inc"), true);
    assert.equal(isEmailDomainMatch("pat@acme.io", "https://acme.com", "Acme Inc"), true);
    assert.equal(isEmailDomainMatch("ops@mail.acme.co.uk", "https://acme.co.uk", "Acme UK"), true);
    assert.equal(isEmailDomainMatch("team@acmeinc.com", "https://acme.com", "Acme Inc"), true);
    assert.equal(
      isEmailDomainMatch(
        "pfirnstahl@johnsbrothers.com",
        "http://www.johnsbrotherssecurity.com",
        "Johns Brothers Security"
      ),
      true
    );
    assert.equal(
      isEmailDomainMatch(
        "mwhiteside@certifiedpower.com",
        "http://www.certifiedpowersolutions.com",
        "Certified Power Solutions"
      ),
      true
    );
    assert.equal(
      isEmailDomainMatch("howiszak@filtec.com", "https://linktr.ee/filtec", "FILTEC"),
      true
    );
    assert.equal(
      isEmailDomainMatch(
        "steve@adapttechteam.com",
        "https://go.adapttechnology.com/Inventor",
        "ADAPT Technology",
        "https://x.com/AdaptTechTeam"
      ),
      true
    );
    assert.equal(
      isEmailDomainMatch("davidm@unifyes.com", "https://unifytexas.com", "Unify Energy Solutions"),
      true
    );
  });

  it("rejects unrelated domains that only share substrings, prefixes, or generic words", () => {
    assert.equal(isEmailDomainMatch("lee@otherco.com", "https://acme.com", "Acme Inc"), false);
    assert.equal(isEmailDomainMatch("bob@soft.com", "https://microsoft.com", "Microsoft"), false);
    assert.equal(
      isEmailDomainMatch("alex@interglobal.com", "https://interactive.com", "Interactive Corp"),
      false
    );
    assert.equal(
      isEmailDomainMatch("sam@globalbank.com", "https://globallogistics.com", "Global Logistics"),
      false
    );
    assert.equal(
      isEmailDomainMatch("pat@cloudnine.com", "https://cloudflare.com", "Cloudflare"),
      false
    );
    assert.equal(
      isEmailDomainMatch("kim@smartco.com", "https://smartconsolutions.com", "Smartcon"),
      false
    );
    assert.equal(
      isEmailDomainMatch(
        "fake@adapt.com",
        "https://adapttechnology.com",
        "ADAPT Technology",
        "https://x.com/AdaptTechTeam"
      ),
      false
    );
  });
});

describe("name cleaning rules", () => {
  it("cleans first name prefixes and emojis according to spec", () => {
    assert.equal(cleanFirstName("Dr. Jane"), "Jane");
    assert.equal(cleanFirstName("Prof. John"), "John");
    assert.equal(cleanFirstName("Dr. Mary Ann"), "Mary");
    assert.equal(cleanFirstName("Jane Smith"), "Jane Smith");
    assert.equal(cleanFirstName("🚀 Jane Smith"), "Jane");
    assert.equal(cleanFirstName("Sir Arthur Pendelton"), "Arthur");
    assert.equal(cleanFirstName("לימור"), "לימור");
  });

  it("cleans company suffixes and extra headlines according to spec", () => {
    assert.equal(
      cleanCompanyName("Forceget Supply Chain Logistics - Powered by AI"),
      "Forceget Supply Chain Logistics"
    );
    assert.equal(cleanCompanyName("TFWW, Inc (TForce Worldwide)"), "TForce Worldwide");
    assert.equal(cleanCompanyName("Acme Inc"), "Acme");
    assert.equal(cleanCompanyName("Northwind LLC"), "Northwind");
    assert.equal(cleanCompanyName("Example Ltd."), "Example");
    assert.equal(
      cleanCompanyName("Automated Logistics Systems, LLC."),
      "Automated Logistics Systems"
    );
    assert.equal(
      cleanCompanyName("Pride Solutions - Global Consultancy Company"),
      "Pride Solutions"
    );
    assert.equal(
      cleanCompanyName("Pharmacy Healthcare Solutions, LLC (PHSL)"),
      "Pharmacy Healthcare Solutions"
    );
  });
});
