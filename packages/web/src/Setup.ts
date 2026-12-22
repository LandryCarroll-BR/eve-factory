import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { GRADES, Grade } from "@climb/domain/Grade"
import {
  CycleSettings,
  cycleLength,
  dayOf,
  defaultsFor,
  PHASES,
  type PlanType,
  PLAN_TYPES,
  phasesFor,
} from "@climb/domain/Training/Periodization"
import * as Schema from "effect/Schema"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Form, RadioGroup } from "effect/ui/kit"
import { ClimbingUI } from "./Climbing.ts"
import { describeFailure, phaseClass, phaseIcon } from "./format.ts"
import { AppSelect, itemsOf, TextField } from "./kit.ts"

/** What each type of plan does, in a line. */
export const PLAN_TYPE_BLURB: Record<PlanType, string> = {
  Linear: "One quality at a time: capacity, then strength, then power.",
  Undulating: "Train everything every week, with one focus per block.",
}

export const SetupMessage = UiSchema.TaggedEnum({
  SelectedType: { type: Schema.Literals(PLAN_TYPES) },
  SelectedBaseline: { grade: Grade },
  SelectedSessionsPerWeek: { sessionsPerWeek: Schema.Int },
  UpdatedStartsOn: { startsOn: Schema.String },
  SubmittedSetup: {},
  SucceededStartPlan: {},
  FailedStartPlan: { reason: Schema.String },
})

/**
 * The settings the form starts from: `last`, the stopped plan's, with a Linear
 * plan's phase lengths kept while Linear stays picked. An Undulating plan
 * starts on its defaults, since starting a plan takes no focus or block.
 */
const settingsFor = (type: PlanType, baselineGrade: Grade, sessionsPerWeek: number, last: CycleSettings | null): CycleSettings => {
  const defaults = defaultsFor(type, baselineGrade, sessionsPerWeek)
  return defaults._tag === "Linear" && last?._tag === "Linear" ? { ...defaults, weeks: last.weeks } : defaults
}

/**
 * Start a training plan: the grade the climber sends reliably now, how often
 * they climb, and when to start. The dashboard shows the plan once it exists.
 * After a plan is stopped, the form starts from its settings (`last`).
 */
export const Setup = Html.component({
  name: "Setup",
  props: Schema.Struct({ climberId: ClimberId, today: Schema.String, last: Schema.optionalKey(Schema.NullOr(CycleSettings)) }),
  model: Schema.Struct({
    type: Schema.Literals(PLAN_TYPES),
    baselineGrade: Grade,
    sessionsPerWeek: Schema.Int,
    startsOn: Schema.String,
    busy: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  message: SetupMessage,
}).make({
  init: ($) => {
    const last = $.props.last ?? null
    return {
      type: last?._tag ?? "Linear",
      baselineGrade: last?.baselineGrade ?? "V4",
      sessionsPerWeek: last?.sessionsPerWeek ?? 3,
      startsOn: $.props.today,
      busy: false,
      error: null,
    }
  },
  update: {
    SelectedType: ($, { type }) => $.evolve({ type }),
    SelectedBaseline: ($, { grade }) => $.evolve({ baselineGrade: grade }),
    SelectedSessionsPerWeek: ($, { sessionsPerWeek }) => $.evolve({ sessionsPerWeek }),
    UpdatedStartsOn: ($, { startsOn }) => $.evolve({ startsOn }),
    SubmittedSetup: ($) => {
      const settings = settingsFor($.model.type, $.model.baselineGrade, $.model.sessionsPerWeek, $.props.last ?? null)
      return $.evolve({ busy: true, error: null }).run(
        ClimbingUI.StartTrainingPlan.make({
          input: {
            climberId: $.props.climberId,
            startsOn: dayOf($.model.startsOn),
            baselineGrade: $.model.baselineGrade,
            sessionsPerWeek: $.model.sessionsPerWeek,
            type: $.model.type,
            ...(settings._tag === "Linear" ? { weeks: settings.weeks } : {}),
          },
        }).pipe(
          Command.match({
            onSuccess: () => SetupMessage.SucceededStartPlan(),
            onFailure: (failure) => SetupMessage.FailedStartPlan({ reason: describeFailure(failure) }),
          }),
        ),
      )
    },
    SucceededStartPlan: ($) => $.evolve({ busy: false }),
    FailedStartPlan: ($, { reason }) => $.evolve({ busy: false, error: reason }),
  },
  view: (h, model) => {
    const preview = settingsFor(model.type, model.baselineGrade, model.sessionsPerWeek, h.props.last ?? null)
    const phases = phasesFor(preview)
    return Form(h, {
      onEmit: { Submitted: () => SetupMessage.SubmittedSetup() },
      view: (form) =>
    form.root(h.form.class("card stack setup").attr("aria-label", "Start a training plan")).children(
      h.div.class("banner stack").children(
        h.h2("Start a training plan"),
        h.p.class("muted").children(
          model.type === "Linear"
            ? `Your ${cycleLength(preview)}-week cycle repeats after a deload week.`
            : `A ${cycleLength(preview)}-week block, then the focus moves on: strength, power, capacity.`,
        ),
      ),
      RadioGroup(h, {
        key: "type",
        props: { value: model.type, items: PLAN_TYPES.map((value) => ({ value })), name: "type" },
        onEmit: { Picked: ({ value }) => SetupMessage.SelectedType({ type: value as PlanType }) },
        view: (group) =>
          group.root(h.div.class("types").attr("aria-label", "Plan type")).children(
            ...PLAN_TYPES.map((type) =>
              group.radio({ element: h.button.key(type).class("type-option").attr("type", "button"), value: type }).children(
                h.strong(type),
                h.span.class("muted").children(PLAN_TYPE_BLURB[type]),
              ),
            ),
          ),
      }),
      h.div.class("phases").attr("aria-label", "Phases").children(
        ...PHASES.filter((phase) => phases.includes(phase)).map((phase) => {
          const weeks = phases.filter((entry) => entry === phase).length
          return h.div.key(phase).class(phaseClass(phase)).style({ flexGrow: String(weeks) }).children(
            h.strong.class("phase-label").children(phaseIcon(h, phase), model.type === "Undulating" && phase !== "Deload" ? `${phase} focus` : phase),
            h.span.class("muted").children(`${weeks} ${weeks === 1 ? "week" : "weeks"}`),
          )
        }),
      ),
      AppSelect(h, {
        key: "baseline",
        props: { label: "Hardest grade you send reliably", value: model.baselineGrade, items: itemsOf(GRADES), variant: "field" },
        onEmit: { Picked: ({ value }) => SetupMessage.SelectedBaseline({ grade: value as Grade }) },
      }),
      AppSelect(h, {
        key: "sessions",
        props: { label: "Gym sessions per week", value: String(model.sessionsPerWeek), items: itemsOf([1, 2, 3, 4, 5]), variant: "field" },
        onEmit: { Picked: ({ value }) => SetupMessage.SelectedSessionsPerWeek({ sessionsPerWeek: Number(value) }) },
      }),
      TextField(h, {
        key: "startsOn",
        label: "Start on",
        value: model.startsOn,
        onUpdate: (startsOn) => SetupMessage.UpdatedStartsOn({ startsOn }),
        input: (input) => input.attr("type", "date").attr("required", ""),
      }),
      Button(h, { props: { type: "submit", disabled: model.busy } }).class("primary").children(model.busy ? "Starting…" : "Start plan"),
      model.error !== null && h.p.attr("role", "alert").children(model.error),
    ),
    })
  },
})
