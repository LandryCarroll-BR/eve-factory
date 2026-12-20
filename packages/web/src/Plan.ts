import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { PlanState } from "@climb/domain/Climber/ClimberDashboard.view"
import { GRADES, Grade } from "@climb/domain/Grade"
import {
  cycleEnd,
  type CycleSettings,
  dayOf,
  isoOf,
  MAX_CYCLE_WEEKS,
  MIN_CYCLE_WEEKS,
  type Phase,
  PHASES,
  PhaseWeeks,
  phasesOf,
  totalWeeks,
  weekIndexOn,
} from "@climb/domain/Training/Periodization"
import * as Schema from "effect/Schema"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AlertDialog, Button, Dialog } from "effect/ui/kit"
import { ClimbingUI } from "./Climbing.ts"
import { describeFailure, phaseClass, shortDay } from "./format.ts"

type Weeks = PhaseWeeks
type PhaseKey = keyof Weeks

const KEYS: Record<Phase, PhaseKey> = { Capacity: "capacity", Strength: "strength", Power: "power", Deload: "deload" }
/** The schema's bounds for each phase's weeks. */
const BOUNDS: Record<PhaseKey, { readonly min: number; readonly max: number }> = {
  capacity: { min: 1, max: 8 },
  strength: { min: 1, max: 8 },
  power: { min: 1, max: 8 },
  deload: { min: 0, max: 2 },
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

/**
 * How far each phase may move in a cycle whose weeks before `done` are over:
 * a finished phase is locked, and the current one keeps the weeks already
 * trained in it. This mirrors `ChangesPastWeeks`.
 */
export const phaseLimits = (weeks: Weeks, done: number) => {
  let start = 0
  return PHASES.map((phase) => {
    const key = KEYS[phase]
    const from = start
    start += weeks[key]
    const finished = weeks[key] > 0 ? start <= done : from < done
    const min = Math.max(BOUNDS[key].min, Math.min(done - from, weeks[key]))
    return { phase, key, finished, min, max: BOUNDS[key].max }
  })
}

/** Why a phase draft can't be saved, or `null`. */
const draftProblem = (weeks: Weeks, startsOn: number, today: number): string | null => {
  const total = totalWeeks(weeks)
  if (total < MIN_CYCLE_WEEKS) return `Cycles run ${MIN_CYCLE_WEEKS}–${MAX_CYCLE_WEEKS} weeks — add ${plural(MIN_CYCLE_WEEKS - total, "week")}.`
  if (total > MAX_CYCLE_WEEKS) return `Cycles run ${MIN_CYCLE_WEEKS}–${MAX_CYCLE_WEEKS} weeks — remove ${plural(total - MAX_CYCLE_WEEKS, "week")}.`
  if (cycleEnd(startsOn, weeks) <= today) return "That would end the cycle by today."
  return null
}

type Failure = Parameters<typeof describeFailure>[0]

/** A plan rejection in words, with the numbers it carries. */
const describePlanFailure = (failure: Failure): string => {
  if (failure._tag === "Rejected") {
    const r = failure.rejection as { _tag: string; firstEditableWeek?: number; endsOn?: number; min?: number; max?: number }
    switch (r._tag) {
      case "ChangesPastWeeks":
        return `Weeks before week ${r.firstEditableWeek} are done and keep their phase.`
      case "EndsInThePast":
        return `That would end the cycle on ${shortDay(r.endsOn!)}, which has passed.`
      case "CycleLengthOutOfRange":
        return `Cycles run ${r.min}–${r.max} weeks.`
    }
  }
  return describeFailure(failure)
}

export const PlanMessage = UiSchema.TaggedEnum({
  SelectedBaseline: { grade: Grade },
  SelectedSessions: { sessionsPerWeek: Schema.Int },
  ChangedStart: { startsOn: Schema.String },
  RequestedOpenPhases: {},
  RequestedClosePhases: {},
  ClickedStep: { key: Schema.Literals(["capacity", "strength", "power", "deload"]), by: Schema.Int },
  ClickedSavePhases: {},
  RequestedOpenStop: {},
  RequestedCloseStop: {},
  ConfirmedStop: {},
  ClickedRestart: {},
  Succeeded: { notice: Schema.String },
  Failed: { reason: Schema.String },
})
export type PlanMessage = typeof PlanMessage.Type

/** A change went through: the parent shows `notice`. */
export const PlanEvents = UiSchema.TaggedEnum({ Changed: { notice: Schema.String } })

export const PlanModel = Schema.Struct({
  phasesOpen: Schema.Boolean,
  draft: PhaseWeeks,
  stopping: Schema.Boolean,
  busy: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
})
export type PlanModel = typeof PlanModel.Type

type H = Html.H<PlanMessage>

const timeline = (h: H, weeks: Weeks, done: number, label: string, preview = false) =>
  h.div.class("timeline", preview && "preview").attr("aria-label", label).children(
    ...phasesOf(weeks).map((phase, i) =>
      h.div
        .key(String(i))
        .class("week", phaseClass(phase), done === i && "now", done > i && "past")
        .attr("title", `Week ${i + 1}: ${phase}`)
        .children(String(i + 1)),
    ),
  )

/** The phase lengths, each tinted with its phase. */
const phaseCounts = (h: H, weeks: Weeks) =>
  h.span.class("counts").children(
    ...PHASES.map((phase) => h.span.key(phase).class(phaseClass(phase)).attr("title", phase).children(String(weeks[KEYS[phase]]))),
  )

/** A property row whose value opens the native picker of the control laid over it. */
const selectRow = <A extends string | number>(
  h: H,
  label: string,
  shown: string,
  value: A,
  options: ReadonlyArray<A>,
  pick: (value: string) => PlanMessage,
  disabled: boolean,
) =>
  h.label.class("prop").children(
    h.span.class("prop-label").children(label),
    h.span.class("prop-value").attr("aria-hidden", "true").children(shown),
    h.span.class("chevron").attr("aria-hidden", "true"),
    h.select
      .class("overlay")
      .attr("aria-label", label)
      .attr("disabled", disabled ? "" : undefined)
      .value(String(value))
      .on("change", ({ value }) => pick(value))
      .children(...options.map((o) => h.option.key(String(o)).attr("value", String(o)).children(String(o)))),
  )

type PlanProps = { readonly climberId: ClimberId; readonly plan: PlanState }

/** Revise the current cycle with `change` over its settings and start. */
const revise = (
  props: PlanProps,
  change: Partial<CycleSettings & { readonly startsOn: number }>,
  notice: string,
) =>
  ClimbingUI.ReviseCurrentCycle.make({
    input: {
      climberId: props.climberId,
      startsOn: props.plan.current.startsOn,
      ...props.plan.current.settings,
      ...change,
    },
  }).pipe(
    Command.match({
      onSuccess: () => PlanMessage.Succeeded({ notice }),
      onFailure: (failure) => PlanMessage.Failed({ reason: describePlanFailure(failure) }),
    }),
  )

/**
 * The Plan tab: the cycle at a glance and its settings as a list of
 * properties. A pick saves at once; phase lengths are drafted in a sheet with
 * a preview, since a cycle's weeks only add up once every phase is set.
 */
export const Plan = Html.component({
  name: "Plan",
  props: Schema.Struct({ climberId: ClimberId, today: Schema.String, plan: PlanState }),
  model: PlanModel,
  message: PlanMessage,
  events: PlanEvents,
}).make({
  init: ($) => ({ phasesOpen: false, draft: $.props.plan.current.settings.weeks, stopping: false, busy: false, error: null }),
  update: {
    SelectedBaseline: ($, { grade }) =>
      $.evolve({ busy: true, error: null }).run(
        revise($.props, { baselineGrade: grade }, `Baseline set to ${grade}.`),
      ),
    SelectedSessions: ($, { sessionsPerWeek }) =>
      $.evolve({ busy: true, error: null }).run(
        revise($.props, { sessionsPerWeek }, `${plural(sessionsPerWeek, "session")} a week.`),
      ),
    ChangedStart: ($, { startsOn }) =>
      !/^\d{4}-\d{2}-\d{2}$/.test(startsOn) || dayOf(startsOn) === $.props.plan.current.startsOn
        ? $.model
        : $.evolve({ busy: true, error: null }).run(
            revise($.props, { startsOn: dayOf(startsOn) }, `Cycle starts ${shortDay(dayOf(startsOn))}.`),
          ),
    RequestedOpenPhases: ($) => $.evolve({ phasesOpen: true, draft: $.props.plan.current.settings.weeks, error: null }),
    RequestedClosePhases: ($) => $.evolve({ phasesOpen: false }),
    ClickedStep: ($, { key, by }) => {
      const done = weekIndexOn($.props.plan.current.startsOn, dayOf($.props.today))
      const limit = phaseLimits($.props.plan.current.settings.weeks, done).find((l) => l.key === key)!
      const weeks = Math.min(limit.max, Math.max(limit.min, $.model.draft[key] + by))
      return limit.finished ? $.model : $.evolve({ draft: { ...$.model.draft, [key]: weeks } })
    },
    ClickedSavePhases: ($) =>
      $.evolve({ busy: true, error: null }).run(
        revise($.props, { weeks: $.model.draft }, `Phases set: ${plural(totalWeeks($.model.draft), "week")}.`),
      ),
    RequestedOpenStop: ($) => $.evolve({ stopping: true, error: null }),
    RequestedCloseStop: ($) => $.evolve({ stopping: false }),
    ConfirmedStop: ($) =>
      $.evolve({ stopping: false, busy: true, error: null }).run(
        ClimbingUI.StopTrainingPlan.make({ input: { climberId: $.props.climberId } }).pipe(
          Command.match({
            onSuccess: () => PlanMessage.Succeeded({ notice: "Plan stopped." }),
            onFailure: (failure) => PlanMessage.Failed({ reason: describeFailure(failure) }),
          }),
        ),
      ),
    ClickedRestart: ($) =>
      $.evolve({ busy: true, error: null }).run(
        ClimbingUI.StartTrainingPlan.make({
          input: { climberId: $.props.climberId, startsOn: dayOf($.props.today), ...$.props.plan.next },
        }).pipe(
          Command.match({
            onSuccess: () => PlanMessage.Succeeded({ notice: "Plan restarted." }),
            onFailure: (failure) => PlanMessage.Failed({ reason: describeFailure(failure) }),
          }),
        ),
      ),
    Succeeded: ($, { notice }) => $.evolve({ busy: false, phasesOpen: false }).emit(PlanEvents.Changed({ notice })),
    Failed: ($, { reason }) => $.evolve({ busy: false, error: reason }),
  },
  view: (h, model) => {
    const { plan } = h.props
    const cycle = plan.current
    const settings = cycle.settings
    const today = dayOf(h.props.today)
    const done = weekIndexOn(cycle.startsOn, today)
    const active = plan.status === "Active"
    const total = cycle.weeks.length
    const where = done < 0 ? `Starts ${shortDay(cycle.startsOn)}` : done < total ? `Week ${done + 1} of ${total}` : "Ended"
    const limits = phaseLimits(settings.weeks, done)
    const problem = draftProblem(model.draft, cycle.startsOn, today)
    const unchanged = PHASES.every((p) => model.draft[KEYS[p]] === settings.weeks[KEYS[p]])
    const error = model.error !== null && h.p.attr("role", "alert").children(model.error)

    const phasesSheet = Dialog(h, {
      key: "phases",
      props: { open: model.phasesOpen },
      onEmit: {
        RequestedOpen: () => PlanMessage.RequestedOpenPhases(),
        RequestedClose: () => PlanMessage.RequestedClosePhases(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        h.div.class("prop-wrap").children(
          dialog.trigger(h.button.class("prop")).attr("disabled", active ? undefined : "").children(
            h.span.class("prop-label").children("Phases"),
            h.span.class("prop-value").children(phaseCounts(h, settings.weeks), h.span.class("muted").children(` ${total} wk`)),
            h.span.class("chevron").attr("aria-hidden", "true"),
          ),
          dialog.portal(h.div)?.children(
            dialog.backdrop(h.div.class("backdrop")),
            dialog.viewport(h.div.class("sheet-viewport")).children(
              dialog.popup(h.div.class("sheet stack")).children(
                h.div.class("stack").style({ gap: "4px" }).children(
                  dialog.title(h.h2).children("Phases"),
                  dialog.description(h.p.class("muted")).children("Weeks per phase. Finished weeks keep their phase."),
                ),
                h.div.children(
                  ...limits.map((limit) => {
                    const weeks = model.draft[limit.key]
                    return h.div.key(limit.key).class("stepper phase-step", phaseClass(limit.phase)).children(
                      h.span.class("dot").attr("aria-hidden", "true"),
                      h.span.class("phase-name").children(
                        h.strong(limit.phase),
                        limit.finished && h.span.class("muted").children("Done"),
                      ),
                      Button(h, {
                        props: { disabled: limit.finished || weeks <= limit.min },
                        onPress: PlanMessage.ClickedStep({ key: limit.key, by: -1 }),
                      }).attr("aria-label", `Fewer ${limit.phase} weeks`).children("−"),
                      h.output.attr("aria-label", `${limit.phase} weeks`).children(String(weeks)),
                      Button(h, {
                        props: { disabled: limit.finished || weeks >= limit.max },
                        onPress: PlanMessage.ClickedStep({ key: limit.key, by: 1 }),
                      }).attr("aria-label", `More ${limit.phase} weeks`).children("+"),
                    )
                  }),
                ),
                timeline(h, model.draft, done, "Preview", true),
                problem === null
                  ? h.p.class("muted").attr("aria-live", "polite").children(
                      `${plural(totalWeeks(model.draft), "week")} · ends ${shortDay(cycleEnd(cycle.startsOn, model.draft))}`,
                    )
                  : h.p.class("danger").attr("aria-live", "polite").children(problem),
                model.phasesOpen && error,
                h.div.class("row actions").children(
                  Button(h, { element: dialog.close(h.button) }).children("Cancel"),
                  Button(h, {
                    props: { disabled: problem !== null || unchanged || model.busy },
                    onPress: PlanMessage.ClickedSavePhases(),
                  }).class("primary").children(model.busy ? "Saving…" : "Save"),
                ),
              ),
            ),
          ),
        ),
    })

    const stopDialog = AlertDialog(h, {
      key: "stop",
      props: { open: model.stopping },
      onEmit: {
        RequestedOpen: () => PlanMessage.RequestedOpenStop(),
        RequestedClose: () => PlanMessage.RequestedCloseStop(),
        Settled: () => undefined,
      },
      view: (alert) =>
        h.div.class("row").children(
          alert.trigger(h.button.class("link danger")).children("Stop plan…"),
          alert.portal(h.div)?.children(
            alert.backdrop(h.div.class("backdrop")),
            alert.viewport(h.div.class("sheet-viewport center")).children(
              alert.popup(h.div.class("sheet dialog stack")).children(
                alert.title(h.h2).children("Stop the plan?"),
                alert.description(h.p.class("muted")).children(
                  `Cycle ${cycle.number} stops today and no further cycles start. You can restart it later.`,
                ),
                h.div.class("row actions").children(
                  alert.initialFocus(Button(h, { element: alert.close(h.button) })).children("Cancel"),
                  Button(h, { onPress: PlanMessage.ConfirmedStop() }).class("danger-fill").children("Stop plan"),
                ),
              ),
            ),
          ),
        ),
    })

    return h.div.class("stack").children(
      h.section.class("card stack").attr("aria-label", "Cycle").children(
        h.div.class("stack").style({ gap: "2px" }).children(
          h.h2(`Cycle ${cycle.number}`),
          h.p.class("muted").children(`${shortDay(cycle.startsOn)} – ${shortDay(cycle.endsOn)} · ${active ? where : "Stopped"}`),
        ),
        timeline(h, settings.weeks, active ? done : -1, "Weeks"),
      ),
      active
        ? h.section.class("card props").attr("aria-label", "Plan settings").children(
            h.label.class("prop").children(
              h.span.class("prop-label").children("Start date"),
              h.input
                .class("prop-date")
                .attr("type", "date")
                .attr("required", "")
                .value(isoOf(cycle.startsOn))
                .on("change", ({ value }) => PlanMessage.ChangedStart({ startsOn: value })),
            ),
            selectRow(h, "Baseline", settings.baselineGrade, settings.baselineGrade, GRADES, (v) => PlanMessage.SelectedBaseline({ grade: v as Grade }), model.busy),
            selectRow(h, "Sessions / week", String(settings.sessionsPerWeek), settings.sessionsPerWeek, [1, 2, 3, 4, 5], (v) => PlanMessage.SelectedSessions({ sessionsPerWeek: Number(v) }), model.busy),
            phasesSheet,
            h.div.class("prop-foot row spread").children(
              h.span.class("muted").children(`Next cycle starts ${shortDay(cycle.endsOn)} with these settings.`),
              stopDialog,
            ),
          )
        : h.section.class("card stack").children(
            h.h2("Training plan stopped"),
            h.p.class("muted").children("Restart to begin a new cycle today with your latest settings."),
            Button(h, { props: { disabled: model.busy }, onPress: PlanMessage.ClickedRestart() }).class("primary").children("Restart plan"),
          ),
      !model.phasesOpen && error,
    )
  },
})
