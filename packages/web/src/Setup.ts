import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { GRADES, Grade } from "@climb/domain/Grade"
import { DEFAULT_WEEKS, dayOf, totalWeeks } from "@climb/domain/Training/Periodization"
import * as Schema from "effect/Schema"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { ClimbingUI } from "./Climbing.ts"
import { describeFailure } from "./format.ts"

export const SetupMessage = UiSchema.TaggedEnum({
  SelectedBaseline: { grade: Grade },
  SelectedSessionsPerWeek: { sessionsPerWeek: Schema.Int },
  UpdatedStartsOn: { startsOn: Schema.String },
  SubmittedSetup: {},
  SucceededStartPlan: {},
  FailedStartPlan: { reason: Schema.String },
})

/**
 * Start a training plan: the grade the climber sends reliably now, how often
 * they climb, and when to start. The dashboard shows the plan once it exists.
 */
export const Setup = Html.component({
  name: "Setup",
  props: Schema.Struct({ climberId: ClimberId, today: Schema.String }),
  model: Schema.Struct({
    baselineGrade: Grade,
    sessionsPerWeek: Schema.Int,
    startsOn: Schema.String,
    busy: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  message: SetupMessage,
}).make({
  init: ($) => ({ baselineGrade: "V4", sessionsPerWeek: 3, startsOn: $.props.today, busy: false, error: null }),
  update: {
    SelectedBaseline: ($, { grade }) => $.evolve({ baselineGrade: grade }),
    SelectedSessionsPerWeek: ($, { sessionsPerWeek }) => $.evolve({ sessionsPerWeek }),
    UpdatedStartsOn: ($, { startsOn }) => $.evolve({ startsOn }),
    SubmittedSetup: ($) =>
      $.evolve({ busy: true, error: null }).run(
        ClimbingUI.StartTrainingPlan.make({
          input: {
            climberId: $.props.climberId,
            startsOn: dayOf($.model.startsOn),
            baselineGrade: $.model.baselineGrade,
            sessionsPerWeek: $.model.sessionsPerWeek,
          },
        }).pipe(
          Command.match({
            onSuccess: () => SetupMessage.SucceededStartPlan(),
            onFailure: (failure) => SetupMessage.FailedStartPlan({ reason: describeFailure(failure) }),
          }),
        ),
      ),
    SucceededStartPlan: ($) => $.evolve({ busy: false }),
    FailedStartPlan: ($, { reason }) => $.evolve({ busy: false, error: reason }),
  },
  view: (h, model) =>
    h.form.class("card stack").attr("aria-label", "Start a training plan").on("submit", SetupMessage.SubmittedSetup()).children(
      h.h2("Start a training plan"),
      h.p.class("muted").children(
        `Each ${totalWeeks(DEFAULT_WEEKS)}-week cycle runs ${DEFAULT_WEEKS.capacity} weeks of capacity, `,
        `${DEFAULT_WEEKS.strength} of strength, ${DEFAULT_WEEKS.power} of power and a deload week, then repeats.`,
      ),
      h.label.children(
        "Hardest grade you send reliably",
        h.select
          .value(model.baselineGrade)
          .on("change", ({ value }) => SetupMessage.SelectedBaseline({ grade: value as Grade }))
          .children(...GRADES.map((g) => h.option.key(g).attr("value", g).children(g))),
      ),
      h.label.children(
        "Gym sessions per week",
        h.select
          .value(String(model.sessionsPerWeek))
          .on("change", ({ value }) => SetupMessage.SelectedSessionsPerWeek({ sessionsPerWeek: Number(value) }))
          .children(...[1, 2, 3, 4, 5].map((n) => h.option.key(String(n)).attr("value", String(n)).children(String(n)))),
      ),
      h.label.children(
        "Start on",
        h.input
          .attr("type", "date")
          .value(model.startsOn)
          .on("input", ({ value }) => SetupMessage.UpdatedStartsOn({ startsOn: value })),
      ),
      h.button.class("primary").attr("type", "submit").disabled(model.busy).children("Start plan"),
      model.error !== null && h.p.attr("role", "alert").children(model.error),
    ),
})
