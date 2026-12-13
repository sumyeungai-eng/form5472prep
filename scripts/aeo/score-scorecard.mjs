import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RUNS = 3;
const ENGINES = ["chatgpt", "claude", "gemini", "perplexity", "google_ai"];
const TYPES = new Map([
  ["buyer", "Buyer questions"], ["trust", "Branded trust questions"],
  ["informational", "Informational questions"], ["fact_check", "Fact checks"],
]);
const FLAGS = ["mention", "citation", "recommendation", "warning"];
const REQUIRED = [
  "question_id", "question_type", "engine", "run", "mode", "result", ...FLAGS,
  "recommended_provider_count", "cited_urls", "competitor_cited",
];

function competitorDomains(value, fail) {
  const domains = new Set();
  for (const entry of value.split(";").map((part) => part.trim()).filter(Boolean)) {
    if (entry === "unavailable") continue;
    const href = entry.includes("://") ? entry : `https://${entry}`;
    if (!URL.canParse(href)) fail("Invalid competitor citation URL");
    const url = new URL(href);
    const host = url.hostname.replace(/^www\./, "").replace(/\.$/, "");
    if (!["https:", "http:"].includes(url.protocol) ||
        !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)) {
      fail("competitor_cited must contain domains or HTTP(S) URLs");
    }
    if (host === "form5472prep.com" || host.endsWith(".form5472prep.com")) continue;
    domains.add(host);
  }
  return domains;
}

export function parseScorecard(tsv) {
  const [header, ...lines] = tsv.replace(/^\uFEFF/, "").split(/\r?\n/);
  const columns = header.split("\t");
  const missing = REQUIRED.filter((column) => !columns.includes(column));
  if (missing.length) throw new Error(`Missing v2 columns: ${missing.join(", ")}`);
  if (new Set(columns).size !== columns.length) throw new Error("Duplicate column names");

  const questions = new Map();
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    const fail = (message) => { throw new Error(`Line ${index + 2}: ${message}`); };
    const cells = line.split("\t").map((cell) => cell.trim());
    if (cells.length !== columns.length) fail(`Expected ${columns.length} tab-separated cells`);
    const row = Object.fromEntries(columns.map((column, i) => [column, cells[i]]));
    const { question_id: id, question_type: type, engine, run, mode, result } = row;
    if (!/^[A-Z][A-Z0-9_-]*\d$/.test(id) || !TYPES.has(type)) fail("Invalid question ID or type");
    if (!ENGINES.includes(engine) || !/^[1-3]$/.test(run) || !mode) fail("Invalid engine, run or mode");
    if (!["valid", "failed", "unrecorded"].includes(result)) fail("Invalid result");

    if (!questions.has(id)) questions.set(id, { type, engines: new Map() });
    const question = questions.get(id);
    if (question.type !== type) fail(`Conflicting question types for ${id}`);
    if (!question.engines.has(engine)) question.engines.set(engine, { mode, runs: new Map() });
    const group = question.engines.get(engine);
    if (group.runs.has(run)) fail(`Duplicate slot for ${id}/${engine}/${run}`);
    if (group.mode !== mode) fail(`Mixed modes for ${id}/${engine}`);
    if (result !== "valid") {
      group.runs.set(run, { result });
      continue;
    }

    if (FLAGS.some((flag) => !["yes", "no"].includes(row[flag]))) {
      fail("Valid runs need yes/no for mention, citation, recommendation and warning");
    }
    const [mention, citation, recommendation, warning] = FLAGS.map((flag) => row[flag] === "yes");
    const status = recommendation ? "recommended" : citation ? "cited" : mention ? "named" : "missing";
    if (row.status && row.status !== status) fail(`Legacy status should be ${status}`);
    const providerCount = Number(row.recommended_provider_count);
    if (type === "buyer" && (!/^\d+$/.test(row.recommended_provider_count) ||
        !Number.isSafeInteger(providerCount) || providerCount < Number(recommendation))) {
      fail("Buyer runs need a provider count that includes our recommendation when present");
    }
    group.runs.set(run, {
      result, mention, citation, recommendation, warning, status, providerCount,
      domains: competitorDomains(row.competitor_cited, fail),
    });
  }
  return questions;
}

function rate(count, total) {
  return total ? `${count}/${total} (${(100 * count / total).toFixed(1)}%)` : "—";
}

export function summarizeScorecard(questions) {
  const tables = new Map();
  const gaps = [];
  const domains = new Map();
  for (const id of [...questions.keys()].sort()) {
    const { type, engines } = questions.get(id);
    const missingOn = [];
    if (!tables.has(type)) tables.set(type, []);
    for (const engine of ENGINES.filter((name) => engines.has(name))) {
      const runs = [...engines.get(engine).runs.values()];
      const valid = runs.filter((row) => row.result === "valid");
      const failed = runs.filter((row) => row.result === "failed").length;
      const unrecorded = RUNS - valid.length - failed;
      const counts = FLAGS.map((flag) => valid.filter((row) => row[flag]).length);
      const rates = counts.map((count) => rate(count, valid.length));
      const citationOnly = valid.filter((row) => row.citation && !row.recommendation).length;
      const providerCount = valid.reduce((sum, row) => sum + row.providerCount, 0);
      const share = type === "buyer" ? rate(counts[2], providerCount) : "—";
      tables.get(type).push(`| ${id} | ${engine} | ${valid.length}/${RUNS} | ${failed} | ${unrecorded} | ${rates.join(" | ")} | ${rate(citationOnly, valid.length)} | ${share} |`);

      const missingCount = valid.filter((row) => row.status === "missing").length;
      if (missingCount >= 2) missingOn.push(`${engine} ${missingCount}/${RUNS}`);
      for (const row of valid) {
        for (const domain of row.domains) domains.set(domain, (domains.get(domain) ?? 0) + 1);
      }
    }
    if (missingOn.length >= 2) gaps.push(`- ${id} (${type}) · ${missingOn.join(", ")}`);
  }

  const output = ["# AEO scorecard v2"];
  for (const [type, title] of TYPES) {
    if (!tables.has(type)) continue;
    output.push(
      "", `## ${title}`, "",
      "| Question | Engine | Valid | Failed | Unrecorded | Mention | Citation | Recommendation | Warning | Citation without recommendation | Buyer recommendation share |",
      "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
      ...tables.get(type),
    );
  }
  const ranked = [...domains].sort(([a, n], [b, m]) => m - n || a.localeCompare(b));
  output.push(
    "", "## Recurring gaps", "",
    ...(gaps.length ? gaps : ["No questions meet the threshold."]),
    "", "## Most-cited competitor domains", "",
    ...(ranked.length ? ["| Domain | Answers |", "|---|---:|",
      ...ranked.map(([domain, count]) => `| ${domain} | ${count} |`)] : ["No competitor citations recorded."]),
  );
  return output.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const [path, ...extra] = process.argv.slice(2);
    if (!path || extra.length) throw new Error("Usage: node scripts/aeo/score-scorecard.mjs <scorecard.tsv>");
    console.log(summarizeScorecard(parseScorecard(readFileSync(path, "utf8"))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
