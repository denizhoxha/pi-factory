/**
 * The eight rules of pi-factory (issue #43). They are the same for every project and no flow, pack or hook can switch one off.
 * This module only names them, so that the flow validator (#46) and the window can say which rule a refused entry breaks.
 * Each rule is held by code that already exists; `enforcedBy` names it as `file: function`. test/harness/rules.test.ts
 * attacks every rule through the fake pi and checks that the attack is refused, and test/unit/core/rules.test.ts checks that
 * every function named here still exists.
 */

export type RuleId = "R1" | "R2" | "R3" | "R4" | "R5" | "R6" | "R7" | "R8";
export type Rule = { id: RuleId; title: string; text: string; enforcedBy: string[] };

export const RULES: readonly Rule[] = [
  { id: "R1", title: "Approved files are locked",
    text: "Approved files are hashed and locked; the run stops if one changes.",
    enforcedBy: ["src/index.ts: doApprove", "src/index.ts: checkApprovals", "src/index.ts: lockBroken", "src/index.ts: isLocked"] },
  { id: "R2", title: "Every requirement has a test",
    text: "The contract has numbered requirements, and each one has a test.",
    enforcedBy: ["src/planning/planning.ts: checkStage", "src/planning/planning.ts: requirementIds"] },
  { id: "R3", title: "Tests fail first and are tested",
    text: "Tests exist and fail before the build, and are themselves tested (full test check, or the quick check with the skip recorded); a person may accept a lower rate after seeing the result, and that is recorded.",
    enforcedBy: ["src/planning/planning.ts: checkStage", "src/planning/testcheck-run.ts: runTestcheck", "src/planning/testcheck-run.ts: runQuick", "src/index.ts: nextStage", "src/planning/testcheck-run.ts: acceptTestcheck"] },
  { id: "R4", title: "A gate is an exit code",
    text: "A gate is a command's exit code, never a model's verdict.",
    enforcedBy: ["src/index.ts: gate"] },
  { id: "R5", title: "Sessions get only what the plan allows",
    text: "Every session starts with pi's discovery off and gets only what the approved plan allows.",
    enforcedBy: ["src/sessions/allowlist.ts: piArgs", "src/sessions/allowlist.ts: allowedFor", "src/sessions/allowlist.ts: toolVerdict"] },
  { id: "R6", title: "A step writes only its files",
    text: "A step writes only its listed files, and the engine's own guards on tool calls always apply.",
    enforcedBy: ["src/run/guard.ts: toolCallVerdict", "src/core/regulator.ts: bareWait", "src/core/regulator.ts: outsideDelete"] },
  { id: "R7", title: "Nothing is committed while red",
    text: "Nothing is committed until the gate and every blocking stage are green.",
    enforcedBy: ["src/index.ts: deliver", "src/run/stages.ts: runStage"] },
  { id: "R8", title: "A person approves and accepts",
    text: "A person approves before the build, gives the sign-offs the flow asks for, and accepts the result at the end; every pause, skip and waiver is recorded.",
    enforcedBy: ["src/index.ts: doRun", "src/index.ts: checkApprovals", "src/index.ts: stop", "src/run/signoff-run.ts: answerSignoff"] },
];

/** The rule in one line, for a message: "R4 (A gate is an exit code): A gate is a command's exit code, …". */
export function ruleText(id: string): string {
  const r = RULES.find((x) => x.id === id);
  if (!r) throw new Error(`No rule ${id}: the rules are ${RULES.map((x) => x.id).join(", ")}`);
  return `${r.id} (${r.title}): ${r.text}`;
}
