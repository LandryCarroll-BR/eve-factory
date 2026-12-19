import { z } from "zod"

// What each station returns to `run_pipeline` (agent/tools/run_pipeline.ts),
// passed as `outputSchema` so the pipeline reads typed values, not prose.

/** The most times the reviewer can send work back to the implementer. */
export const MAX_REVIEW_ROUNDS = 2

export const Plan = z.object({
  summary: z.string().describe("What will change and why, in two or three sentences."),
  acceptanceCriteria: z
    .array(z.string())
    .describe("Checks a reviewer can confirm from the diff alone, one per item."),
  files: z.array(z.string()).describe("Files to change or add, repository-relative."),
  skill: z
    .enum(["domain-feature", "ui-screen", "ci-triage", "none"])
    .describe("The implementer skill that matches the change."),
  branch: z.string().describe("Branch to create: factory/<feat|fix|chore>-<short-slug>, or the PR's existing factory/* branch."),
  questions: z
    .array(z.string())
    .describe("Questions that block the work because the answer changes what gets built. Empty when none."),
})
export type Plan = z.infer<typeof Plan>

export const Implementation = z.object({
  branch: z.string().describe("The pushed branch."),
  headSha: z.string().describe("The pushed commit."),
  verifyPassed: z.boolean().describe("Whether the last verify call passed."),
  notes: z.string().describe("What changed, anything left undone, and why."),
  lessons: z
    .array(z.string())
    .describe(
      "Durable facts about this repository you had to discover, which would have saved time had you known them up front: pinned versions, setup steps, commands to avoid. Not what you changed. Empty when none.",
    ),
})
export type Implementation = z.infer<typeof Implementation>

export const Finding = z.object({
  criterion: z.string().describe("The acceptance criterion, or 'general' for a bug outside them."),
  problem: z.string().describe("What is wrong, concretely."),
  file: z.string().describe("Where, as path or path:line. Empty when it isn't one place."),
})
export type Finding = z.infer<typeof Finding>

export const ReviewVerdict = z.object({
  verdict: z.enum(["approve", "changes"]),
  findings: z.array(Finding).describe("Problems that must be fixed. Empty when the verdict is approve."),
})
export type ReviewVerdict = z.infer<typeof ReviewVerdict>

const bullets = (items: ReadonlyArray<string>) => items.map((item) => `- ${item}`).join("\n")

/** The analyst's message: the request plus whatever the orchestrator knows. */
export const analystMessage = (request: string, context: string | undefined, base: string) =>
  [
    `Plan this change to the repository (base branch \`${base}\`).`,
    "",
    "## Request",
    request,
    ...(context ? ["", "## Context", context] : []),
  ].join("\n")

/** The implementer's first message: the whole plan, since it never saw the request. */
export const implementerMessage = (plan: Plan, request: string, base: string) =>
  [
    `Implement this plan on branch \`${plan.branch}\`, from \`${base}\`. Push the branch. Don't open a pull request.`,
    "",
    "## Request",
    request,
    "",
    "## Plan",
    plan.summary,
    "",
    "## Acceptance criteria",
    bullets(plan.acceptanceCriteria),
    "",
    "## Files",
    bullets(plan.files),
    "",
    plan.skill === "none"
      ? "No skill matches; follow AGENTS.md."
      : `Read the \`${plan.skill}\` skill first: \`cat "$HOME/.agents/skills/${plan.skill}/SKILL.md"\`, and follow it.`,
  ].join("\n")

/** Sends review findings back to the implementer, in the same session. */
export const fixMessage = (verdict: ReviewVerdict, round: number) =>
  [
    `The reviewer asked for changes (round ${round} of ${MAX_REVIEW_ROUNDS}). Fix each finding, run verify, and push to the same branch.`,
    "",
    ...verdict.findings.map((f) => `- [${f.criterion}] ${f.problem}${f.file ? ` (${f.file})` : ""}`),
  ].join("\n")

/** The reviewer's message: the plan and the pushed branch, nothing else. */
export const reviewerMessage = (plan: Plan, implementation: Implementation, base: string) =>
  [
    `Review branch \`${implementation.branch}\` (pushed head ${implementation.headSha}) against \`${base}\`.`,
    "",
    "## What it should do",
    plan.summary,
    "",
    "## Acceptance criteria",
    bullets(plan.acceptanceCriteria),
  ].join("\n")
