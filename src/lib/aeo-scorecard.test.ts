import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseScorecard, summarizeScorecard } from "../../scripts/aeo/score-scorecard.mjs";

const fixture = readFileSync(new URL("../../scripts/aeo/fixtures/scorecard-v2.tsv", import.meta.url), "utf8");

describe("AEO scorecard v2 fixture", () => {
  it("keeps a source-only citation and a discouraging answer independent of recommendation", () => {
    const questions = parseScorecard(fixture);
    expect(questions.get("Q09").engines.get("chatgpt").runs.get("2")).toMatchObject({
      mention: false, citation: true, recommendation: false, warning: false, status: "cited",
    });
    expect(questions.get("Q12").engines.get("chatgpt").runs.get("2")).toMatchObject({
      mention: true, citation: true, recommendation: false, warning: true, status: "cited",
    });
  });

  it("reports valid-answer rates, recurring gaps, and distinct competitor domains", () => {
    const report = summarizeScorecard(parseScorecard(fixture));
    expect(report).toContain("| V02 | chatgpt | 3/3 | 0 | 0 | 1/3 (33.3%) | 0/3 (0.0%) | 1/3 (33.3%) | 0/3 (0.0%) | 0/3 (0.0%) | 1/2 (50.0%) |");
    expect(report).toContain("| Q09 | gemini | 2/3 | 1 | 0 |");
    expect(report).toContain("## Branded trust questions\n\n| Question");
    expect(report).toContain("## Recurring gaps\n\n- Q09 (buyer) · chatgpt 2/3, gemini 2/3\n\n## Most-cited competitor domains");
    expect(report).toContain("| doola.com | 2 |\n| edetax.com | 1 |\n| firstbase.io | 1 |");
    expect(report).not.toContain("irs.gov");
    expect(report).not.toContain("form5472prep.com");

    const withoutSecondGeminiAnswer = fixture.split("\n")
      .filter((line) => !line.includes("\tQ09\tbuyer\tgemini\t2\t")).join("\n");
    const incomplete = summarizeScorecard(parseScorecard(withoutSecondGeminiAnswer));
    expect(incomplete).toContain("| Q09 | gemini | 1/3 | 1 | 1 |");
    expect(incomplete).toContain("No questions meet the threshold.");
  });

  it("rejects duplicate run slots and mixed modes in a cycle", () => {
    const firstRun = fixture.split("\n")[1];
    expect(() => parseScorecard(`${fixture.trimEnd()}\n${firstRun}\n`)).toThrow(/Duplicate slot/);
    const mixedModes = fixture.replace("\t3\ttemporary / search\t", "\t3\tlogged out / search\t");
    expect(() => parseScorecard(mixedModes)).toThrow(/Mixed modes/);
  });
});
