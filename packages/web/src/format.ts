import type { Day, Phase, WorkoutType } from "@climb/domain/Training/Periodization"
import { isoOf, WORKOUTS } from "@climb/domain/Training/Periodization"
import type { Html } from "effect/ui/html"

/** A short reason for a failed command: the rejection's tag (and its reason when it has one). */
export const describeFailure = (
  failure:
    | { readonly _tag: "Rejected"; readonly rejection: { readonly _tag: string } }
    | { readonly _tag: "Denied" | "Unknown" | "TimedOut" },
): string => {
  if (failure._tag !== "Rejected") return failure._tag === "Denied" ? "Signed out: reload to sign in" : "Couldn't reach the server, try again"
  const rejection = failure.rejection as { readonly _tag: string; readonly reason?: string }
  return rejection.reason ?? rejection._tag.replace(/([a-z])([A-Z])/g, "$1 $2")
}

export const workoutTitle = (type: WorkoutType): string => WORKOUTS[type].title

export const phaseClass = (phase: Phase): string => `phase-${phase.toLowerCase()}`

/** The phase's icon, tinted with its color. Decorative: the phase's name is always shown or given beside it. */
export const phaseIcon = <M>(h: Html.H<M>, phase: Phase) =>
  h.span.class("phase-icon", phaseClass(phase)).attr("aria-hidden", "true")

/** A phase as a badge: its icon and name (or `label`) in its color. */
export const phaseBadge = <M>(h: Html.H<M>, phase: Phase, label: string = phase) =>
  h.span.class("badge", phaseClass(phase)).children(phaseIcon(h, phase), label)

/** `2027-01-04` as `Jan 4`. */
export const shortDate = (isoDate: string): string =>
  new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })

/** Today in the climber's own time zone, `YYYY-MM-DD`. */
export const localToday = (now: Date): string => {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** A short label for a plan day, such as "Jan 4". */
export const shortDay = (day: Day): string => shortDate(isoOf(day))
