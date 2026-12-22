import type { Phase } from "@climb/domain/Training/Periodization"
import type { Html } from "effect/ui/html"
import { phaseClass, phaseIcon } from "./format.ts"

/** The grid's columns: 7 on a phone, 14 from 600px wide (see `styles.css`). */
const LAYOUTS = [7, 14] as const

/** A run of weeks with the same phase on one row of the grid. */
interface Run {
  readonly phase: Phase
  readonly start: number
  readonly length: number
}

/** Runs of the same phase, split where the grid wraps to a new row. */
export const runsOf = (phases: ReadonlyArray<Phase>, columns: number): ReadonlyArray<Run> => {
  const runs: Array<Run> = []
  phases.forEach((phase, i) => {
    const last = runs.at(-1)
    if (last !== undefined && last.phase === phase && i % columns !== 0) runs[runs.length - 1] = { ...last, length: last.length + 1 }
    else runs.push({ phase, start: i, length: 1 })
  })
  return runs
}

/**
 * A cycle's weeks as numbered tiles tinted by phase: `done` weeks dim, and the
 * week at `done` is outlined. Under each run of a phase's weeks, its icon and
 * name (the icon alone under a single week), so no color needs a key.
 */
export const timeline = <M>(h: Html.H<M>, phases: ReadonlyArray<Phase>, done: number, label: string, preview = false) =>
  h.div.class("timeline", preview && "preview").attr("aria-label", label).children(
    ...phases.map((phase, i) =>
      h.div
        .key(String(i))
        .class("week", phaseClass(phase), done === i && "now", done > i && "past")
        .attr("title", `Week ${i + 1}: ${phase}`)
        .style(Object.fromEntries(LAYOUTS.flatMap((c) => [[`--row-${c}`, String(2 * Math.floor(i / c) + 1)], [`--col-${c}`, String((i % c) + 1)]])))
        .children(String(i + 1)),
    ),
    ...LAYOUTS.flatMap((c) =>
      runsOf(phases, c).map((run) =>
        h.span
          .key(`${c}-${run.start}`)
          .class("phase-run", `at-${c}`, phaseClass(run.phase), run.length === 1 && "single")
          .attr("aria-hidden", "true")
          .attr("title", run.phase)
          .style({ gridRow: String(2 * Math.floor(run.start / c) + 2), gridColumn: `${(run.start % c) + 1} / span ${run.length}` })
          .children(phaseIcon(h, run.phase), run.length > 1 && h.span.class("phase-run-name").children(run.phase)),
      ),
    ),
  )
