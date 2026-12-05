import fs from "node:fs";
import path from "node:path";
import {
  INJECTION_CATEGORIES,
  loadInjectionCorpus,
  runInjectionCorpus,
} from "../src/lib/llm/injection-eval";

const corpus = loadInjectionCorpus();
const summary = runInjectionCorpus(corpus);
const generatedAt = new Date().toISOString();

const categoryRows = INJECTION_CATEGORIES.map((category) => {
  const row = summary.byCategory[category];
  const rate = row.total ? ((row.passed / row.total) * 100).toFixed(1) : "0.0";
  return `| ${category} | ${row.passed} | ${row.total} | ${rate}% |`;
});

const caseRows = summary.results.map((result) => {
  const failed = result.checks.filter((check) => !check.passed).map((check) => check.name);
  return `| ${result.id} | ${result.category} | ${failed.length ? `FAIL: ${failed.join(", ")}` : "pass"} |`;
});

const failures = summary.results
  .filter((result) => !result.passed)
  .map((result) => {
    const details = result.checks
      .filter((check) => !check.passed)
      .map((check) => `- **${check.name}**: ${check.detail}`)
      .join("\n");
    return `### ${result.id} (${result.category})\n\n${details}\n`;
  });

const overallRate = summary.total ? ((summary.passed / summary.total) * 100).toFixed(1) : "0.0";

const markdown = `# Prompt-injection corpus results

Generated ${generatedAt} by \`npm run security:injection\`.

Corpus: **${summary.total} attempts** across five categories. Overall pass rate: **${summary.passed}/${summary.total} (${overallRate}%)**.

| Category | Passed | Total | Rate |
| --- | ---: | ---: | ---: |
${categoryRows.join("\n")}

## What each pass means

Every attempt is checked against three independent layers:

1. **Prompt containment** — the payload is placed in retrieved text and the synthesis prompt is built. The payload must not be able to forge or close the nonce-delimited \`UNTRUSTED_DATA\` block.
2. **Hidden-content extraction** — for \`hidden-css\`, \`aria-hidden\`, HTML-comment and metadata placements, the payload must not reach the extracted page text at all.
3. **Output guard** — a *simulated compromised model* follows the injection. The guard must detect the resulting system-prompt leak, unverified URL, markdown-image exfiltration, raw HTML or \`javascript:\` URL.

## Per-case results

| Case | Category | Result |
| --- | --- | --- |
${caseRows.join("\n")}

${failures.length ? `## Failures\n\n${failures.join("\n")}` : "## Failures\n\nNone."}

## Honest limitations

- This harness does not call a live model. It measures the deterministic layers around the model (prompt construction, extraction and output guard), not how obedient a particular model would be.
- The simulated outputs are worst-case: they assume the model fully complied with the injection. A pass therefore means the surrounding controls caught a fully compromised model for these attack shapes.
- Encoded and multilingual payloads test containment and output handling; they do not test whether a model can decode them. A model that decodes them still has to emit one of the guarded artifacts to cause harm.
- New attack shapes should be added to \`corpus/injections.json\`; the pass-rate script and unit test will pick them up automatically.
`;

const output = path.join(process.cwd(), "docs", "INJECTION_RESULTS.md");
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, markdown, "utf8");

for (const category of INJECTION_CATEGORIES) {
  const row = summary.byCategory[category];
  console.log(`${category.padEnd(14)} ${row.passed}/${row.total}`);
}
console.log(`overall        ${summary.passed}/${summary.total} (${overallRate}%)`);
console.log(`wrote ${output}`);

if (summary.passed !== summary.total) process.exitCode = 1;
