import type { Phase } from "@climb/domain/Training/Periodization"
import type { Html } from "effect/ui/html"
import { phaseClass } from "./format.ts"

/** A cycle's weeks as numbered tiles tinted by phase: `done` weeks dim, and the week at `done` is outlined. */
export const timeline = <M>(h: Html.H<M>, phases: ReadonlyArray<Phase>, done: number, label: string, preview = false) =>
  h.div.class("timeline", preview && "preview").attr("aria-label", label).children(
    ...phases.map((phase, i) =>
      h.div
        .key(String(i))
        .class("week", phaseClass(phase), done === i && "now", done > i && "past")
        .attr("title", `Week ${i + 1}: ${phase}`)
        .children(String(i + 1)),
    ),
  )
