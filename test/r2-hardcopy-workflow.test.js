const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { jsPDF } = require("jspdf");
const { PDFParse } = require("pdf-parse");

const { normalizeMaster, resolveProfile } = require("../resume-resolve");
const { validateProfile } = require("../lib/validate");
const { upgradeCloudflareR2AndHardCopy } = require("../lib/migrations");
const seedProfiles = require("../lib/seed-profiles");
const { buildResumePdf } = require("../resume-pdf");

const RAW = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "resume-data.json"), "utf8"));

const extractPdfText = async (doc) => {
  const buf = Buffer.from(doc.output("arraybuffer"));
  const parser = new PDFParse({ data: buf });
  try {
    return (await parser.getText()).text;
  } finally {
    await parser.destroy();
  }
};

test("migration 008 adds Cloudflare R2 and Hard COpy verified details idempotently", () => {
  const legacyDoc = JSON.parse(JSON.stringify(RAW));
  const cloud = legacyDoc.skills.find((s) => s.id === "skill-cloud-data-platforms");
  cloud.items = cloud.items.filter((i) => i !== "Cloudflare R2");
  const anek = legacyDoc.projects.find((p) => p.id === "project-anekaroopam");
  anek.technologies = anek.technologies.filter((t) => t !== "Cloudflare R2");
  anek.bullets = anek.bullets.filter((b) => !/Cloudflare R2/.test(b));
  const hc = legacyDoc.projects.find((p) => p.id === "project-hard-copy");
  hc.bullets = ["Structured as an iPadOS and macOS app with a shared HardCopyCore Swift package"];
  hc.needsReview = true;

  assert.equal(upgradeCloudflareR2AndHardCopy(legacyDoc), true);
  assert.ok(cloud.items.includes("Cloudflare R2"));
  assert.ok(anek.technologies.includes("Cloudflare R2"));
  assert.ok(anek.bullets.some((b) => b.includes("Cloudflare R2")));
  assert.equal(hc.bullets.length, 3);
  assert.equal(hc.needsReview, false);

  // Idempotent on second run
  assert.equal(upgradeCloudflareR2AndHardCopy(legacyDoc), false);
});

test("migration 008 preserves custom user-edited Hard COpy bullets", () => {
  const customDoc = JSON.parse(JSON.stringify(RAW));
  const hc = customDoc.projects.find((p) => p.id === "project-hard-copy");
  hc.bullets = ["Custom bullet 1", "Custom bullet 2"];
  assert.equal(upgradeCloudflareR2AndHardCopy(customDoc), false);
  assert.deepEqual(hc.bullets, ["Custom bullet 1", "Custom bullet 2"]);
});

test("resolveProfile and validateProfile support selectedSkillItems and selectedProjectBullets", () => {
  const master = normalizeMaster(RAW);
  const de = seedProfiles.find((p) => p.id === "data-engineer");
  const customProfile = {
    ...de,
    projectDetail: "detailed",
    options: {
      ...de.options,
      selectedSkillItems: {
        "skill-cloud-data-platforms": ["Cloudflare R2"],
      },
      selectedProjectBullets: {
        "project-hard-copy": [master.projects.find((p) => p.id === "project-hard-copy").bullets[1]],
      },
    },
  };

  const { errors } = validateProfile(customProfile, master);
  assert.deepEqual(errors, []);

  const resolved = resolveProfile(customProfile, master);
  const cloudGroup = resolved.skills.find((s) => s.group === "Cloud and Data Platforms");
  assert.deepEqual(cloudGroup.items, ["Cloudflare R2"]);

  const hardCopy = resolved.projects.find((p) => p.id === "project-hard-copy");
  assert.equal(hardCopy.bullets.length, 1);
  assert.ok(hardCopy.bullets[0].includes("PDF export and page rendering"));
});

test("Data Engineer PDF includes Cloudflare R2 and Hard COpy, and detailed PDF includes Hard COpy bullets", async () => {
  const master = normalizeMaster(RAW);
  const de = seedProfiles.find((p) => p.id === "data-engineer");
  const resolvedDe = resolveProfile(de, master);
  const deText = await extractPdfText(buildResumePdf(jsPDF, resolvedDe, { accentColor: resolvedDe.accentColor }));
  assert.ok(deText.includes("Cloudflare R2"), "Data Engineer PDF should include Cloudflare R2");
  assert.ok(deText.includes("Hard COpy"), "Data Engineer PDF should include Hard COpy");

  const detailed = resolveProfile(
    {
      ...de,
      projectDetail: "detailed",
      selectedProjects: ["project-hard-copy", "project-anekaroopam"],
    },
    master
  );
  const detailedText = await extractPdfText(buildResumePdf(jsPDF, detailed, { accentColor: detailed.accentColor }));
  assert.ok(detailedText.includes("reusable rendering architecture"), "Detailed PDF includes Hard COpy bullets");
  assert.ok(detailedText.includes("Cloudflare R2"), "Detailed PDF includes Cloudflare R2");
});

test("Admin UI separates experience, skill groups/items, independent projects/bullets, and education", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "admin", "index.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "..", "admin", "admin.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "..", "admin", "admin.css"), "utf8");
  assert.ok(html.includes('id="experience-checkboxes"'));
  assert.ok(html.includes('id="skills-checkboxes"'));
  assert.ok(html.includes('id="projects-checkboxes"'));
  assert.ok(html.includes('id="education-checkboxes"'));
  assert.ok(js.includes("data-skill-item"));
  assert.ok(js.includes("data-proj-bullet"));
  assert.ok(!/\.checkbox-tree\s*\{[^}]*max-height:\s*240px/.test(css), "checklist containers must not clip items at 240px");
});
