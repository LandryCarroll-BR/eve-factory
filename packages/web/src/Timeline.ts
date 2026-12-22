import { type Phase, PHASES } from "@climb/domain/Training/Periodization"
import type { Html } from "effect/ui/html"
import { phaseClass, phaseIcon } from "./format.ts"

/**
 * A cycle's weeks as numbered tiles tinted by phase: `done` weeks dim, and the
 * week at `done` is outlined. A legend under the tiles names each phase shown.
 */
export const timeline = <M>(h: Html.H<M>, phases: ReadonlyArray<Phase>, done: number, label: string, preview = false) =>
  h.div.class("timeline-wrap").children(
    h.div.class("timeline", preview && "preview").attr("aria-label", label).children(
      ...phases.map((phase, i) =>
        h.div
          .key(String(i))
          .class("week", phaseClass(phase), done === i && "now", done > i && "past")
          .attr("title", `Week ${i + 1}: ${phase}`)
          .children(String(i + 1)),
      ),
    ),
    h.div.class("phase-legend").attr("aria-hidden", "true").children(
      ...PHASES.filter((phase) => phases.includes(phase)).map((phase) =>
        h.span.key(phase).class("badge", phaseClass(phase)).children(phaseIcon(h, phase), phase),
      ),
    ),
  )
