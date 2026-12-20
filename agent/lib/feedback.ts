import { createHash, timingSafeEqual } from "node:crypto"

// In-app feedback (agent/channels/feedback.ts). The Climbing Worker forwards a
// signed-in climber's feedback here, and the channel files it as a GitHub issue
// labelled `factory`, which agent/channels/github.ts runs unattended. The parts
// that decide are kept here so they can be tested.

/** The longest feedback accepted, in characters. */
export const MAX_FEEDBACK_LENGTH = 2000

/** Shortest accepted `FACTORY_INTAKE_TOKEN`, so an empty or guessable one can't stand in for it. */
export const MIN_INTAKE_TOKEN_LENGTH = 32

/** The app's tabs, as the Worker sends them. */
export const FEEDBACK_TABS: ReadonlySet<string> = new Set(["Today", "Log", "Plan", "Progress"])

/** Labels on a feedback issue: `factory` starts the run, `feedback` tells it where the text came from. */
export const FEEDBACK_LABEL = "feedback"
export const FEEDBACK_LABELS: ReadonlyArray<string> = ["factory", FEEDBACK_LABEL]

export const FEEDBACK_MARKER = "<!-- climb-factory:feedback -->"

const TITLE_LENGTH = 72

export interface Feedback {
  readonly text: string
  readonly tab: string | null
}

/** The feedback in a request body, or `null` if it isn't `{ text, tab? }` within the limits. */
export const parseFeedback = (body: unknown): Feedback | null => {
  if (typeof body !== "object" || body === null) return null
  const { text, tab } = body as { text?: unknown; tab?: unknown }
  if (typeof text !== "string") return null
  const trimmed = text.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_FEEDBACK_LENGTH) return null
  if (tab !== undefined && tab !== null && (typeof tab !== "string" || !FEEDBACK_TABS.has(tab))) return null
  return { text: trimmed, tab: typeof tab === "string" ? tab : null }
}

/** The issue a piece of feedback becomes. The text is quoted, so it reads as the climber's words, not the bot's. */
export const feedbackIssue = (feedback: Feedback) => {
  const firstLine = feedback.text.split("\n")[0]!.trim()
  const summary = firstLine.length > TITLE_LENGTH ? `${firstLine.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : firstLine
  const quoted = feedback.text
    .split("\n")
    .map((line) => (line.length === 0 ? ">" : `> ${line}`))
    .join("\n")
  const where = feedback.tab === null ? "" : ` on the ${feedback.tab} tab`
  return {
    title: `Feedback: ${summary}`,
    body: `The climber sent this from Climb Log${where}:\n\n${quoted}\n\nFiled by the in-app feedback form. The factory picks it up unattended: it opens a draft PR, or comments here if it needs more.\n\n${FEEDBACK_MARKER}`,
    labels: [...FEEDBACK_LABELS],
  }
}

const digest = (text: string) => createHash("sha256").update(text).digest()

/**
 * Whether `presented` is the intake token. Both are hashed first, so the
 * comparison takes the same time whatever their lengths. An unset or short
 * `expected` admits no one.
 */
export const isIntakeToken = (presented: string | null | undefined, expected: string | undefined): boolean => {
  if (expected === undefined || expected.length < MIN_INTAKE_TOKEN_LENGTH) return false
  if (presented == null || presented.length === 0) return false
  return timingSafeEqual(digest(presented), digest(expected))
}
