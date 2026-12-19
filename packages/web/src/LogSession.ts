import { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import { attemptsProblem, Outcome, type Problem, ProblemId, Style } from "@climb/domain/ClimbSession/Problem"
import { GRADES, Grade } from "@climb/domain/Grade"
import * as Option from "effect/Option"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { ClimbingUI } from "./Climbing.ts"
import { describeFailure } from "./format.ts"

const STYLES = Style.literals
const OUTCOMES = Outcome.literals

export const LogSessionMessage = UiSchema.TaggedEnum({
  SelectedGrade: { grade: Grade },
  ClickedFewerAttempts: {},
  ClickedMoreAttempts: {},
  SelectedOutcome: { outcome: Outcome },
  ToggledStyle: { style: Style },
  ClickedLogProblem: {},
  SucceededLogProblem: {},
  ClickedRemoveProblem: { problemId: ProblemId },
  ClickedFinish: {},
  ClickedCancelFinish: {},
  SelectedRpe: { rpe: Schema.Int },
  UpdatedNotes: { notes: Schema.String },
  ClickedSaveFinish: {},
  SucceededFinish: {},
  FailedCommand: { reason: Schema.String },
})
export type LogSessionMessage = typeof LogSessionMessage.Type

export const LogSessionEvents = UiSchema.TaggedEnum({ Finished: {} })

export const LogSessionModel = Schema.Struct({
  grade: Grade,
  attempts: Schema.Int,
  outcome: Outcome,
  styles: Schema.Array(Style),
  /** How many problems this screen has logged, for the next problem id. */
  logged: Schema.Int,
  finishing: Schema.Boolean,
  rpe: Schema.Int,
  notes: Schema.String,
  error: Schema.NullOr(Schema.String),
})
export type LogSessionModel = typeof LogSessionModel.Type

/** A flash takes one attempt and a send at least two; keep the count in step with the outcome. */
const fitAttempts = (outcome: Outcome, attempts: number): number =>
  outcome === "Flash" ? 1 : outcome === "Send" ? Math.max(2, attempts) : Math.max(1, attempts)

const OUTCOME_LABELS: Record<Outcome, string> = { Flash: "Flash", Send: "Sent", Project: "Project" }

const problemRow = (h: Html.H<LogSessionMessage>, problem: Problem) =>
  h.li.key(problem.problemId).children(
    h.div.class("row").children(
      h.span.class("grade").children(problem.grade),
      h.span.class(`outcome-${problem.outcome.toLowerCase()}`).children(OUTCOME_LABELS[problem.outcome]),
      h.span.class("muted").children(
        `${problem.attempts} ${problem.attempts === 1 ? "try" : "tries"}`,
        problem.styles.length > 0 ? ` · ${problem.styles.join(", ")}` : "",
      ),
    ),
    h.button
      .class("link")
      .attr("aria-label", `Remove ${problem.grade}`)
      .on("click", LogSessionMessage.ClickedRemoveProblem({ problemId: problem.problemId }))
      .children("✕"),
  )

/**
 * Log a session problem by problem: tap a grade, set the attempts and the
 * outcome, add styles, then Log. The list below follows the session live.
 */
export const LogSession = Html.component({
  name: "LogSession",
  props: Schema.Struct({ sessionId: ClimbSessionId, seed: Schema.String }),
  model: LogSessionModel,
  message: LogSessionMessage,
  events: LogSessionEvents,
  queries: {
    detail: { query: ClimbingUI.ClimbSessionDetail, args: ({ props }) => ({ key: props.sessionId }) },
  },
}).make({
  init: () => ({
    grade: "V3",
    attempts: 1,
    outcome: "Flash",
    styles: [],
    logged: 0,
    finishing: false,
    rpe: 7,
    notes: "",
    error: null,
  }),
  update: {
    SelectedGrade: ($, { grade }) => $.evolve({ grade }),
    ClickedFewerAttempts: ($) => $.evolve({ attempts: fitAttempts($.model.outcome, $.model.attempts - 1) }),
    ClickedMoreAttempts: ($) => {
      // More than one attempt can't be a flash.
      const outcome = $.model.outcome === "Flash" ? "Send" : $.model.outcome
      return $.evolve({ outcome, attempts: fitAttempts(outcome, $.model.attempts + 1) })
    },
    SelectedOutcome: ($, { outcome }) => $.evolve({ outcome, attempts: fitAttempts(outcome, $.model.attempts) }),
    ToggledStyle: ($, { style }) =>
      $.evolve({
        styles: $.model.styles.includes(style)
          ? $.model.styles.filter((s) => s !== style)
          : [...$.model.styles, style],
      }),
    ClickedLogProblem: ($) => {
      const problem: Problem = {
        problemId: ProblemId.make(`${$.props.seed}:${$.model.logged}`),
        grade: $.model.grade,
        attempts: $.model.attempts,
        outcome: $.model.outcome,
        styles: $.model.styles,
      }
      return $.evolve({ logged: $.model.logged + 1, error: null }).run(
        ClimbingUI.LogProblem.make({ input: { sessionId: $.props.sessionId, problem } }).pipe(
          Command.match({
            onSuccess: () => LogSessionMessage.SucceededLogProblem(),
            onFailure: (failure) => LogSessionMessage.FailedCommand({ reason: describeFailure(failure) }),
          }),
        ),
      )
    },
    // Ready for the next problem: keep the grade, reset the rest.
    SucceededLogProblem: ($) => $.evolve({ attempts: 1, outcome: "Flash", styles: [] }),
    ClickedRemoveProblem: ($, { problemId }) =>
      $.run(
        ClimbingUI.RemoveProblem.make({ input: { sessionId: $.props.sessionId, problemId } }).pipe(
          Command.match({
            onSuccess: () => LogSessionMessage.SucceededLogProblem(),
            onFailure: (failure) => LogSessionMessage.FailedCommand({ reason: describeFailure(failure) }),
          }),
        ),
      ),
    ClickedFinish: ($) => $.evolve({ finishing: true }),
    ClickedCancelFinish: ($) => $.evolve({ finishing: false }),
    SelectedRpe: ($, { rpe }) => $.evolve({ rpe }),
    UpdatedNotes: ($, { notes }) => $.evolve({ notes }),
    ClickedSaveFinish: ($) =>
      $.evolve({ error: null }).run(
        ClimbingUI.FinishClimbSession.make({
          input: {
            sessionId: $.props.sessionId,
            rpe: $.model.rpe,
            notes: $.model.notes.trim() === "" ? null : $.model.notes.trim(),
          },
        }).pipe(
          Command.match({
            onSuccess: () => LogSessionMessage.SucceededFinish(),
            onFailure: (failure) => LogSessionMessage.FailedCommand({ reason: describeFailure(failure) }),
          }),
        ),
      ),
    SucceededFinish: ($) => $.emit(LogSessionEvents.Finished()),
    FailedCommand: ($, { reason }) => $.evolve({ error: reason }),
  },
  view: (h, model) => {
    const detail = Option.flatMap(AsyncResult.value(h.queries.detail), (snapshot) => snapshot.state)
    const problems = Option.match(detail, { onNone: () => [], onSome: (d) => d.problems })
    const sends = problems.filter((p) => p.outcome !== "Project").length
    const invalid = attemptsProblem(model.outcome, model.attempts)
    return h.div.class("stack").children(
      h.div.class("card stack").attr("aria-label", "Log a problem").children(
        h.h2("Log a problem"),
        h.div.class("grades").attr("role", "group").attr("aria-label", "Grade").children(
          ...GRADES.map((grade) =>
            h.button
              .key(grade)
              .class("chip")
              .attr("aria-pressed", `${model.grade === grade}`)
              .on("click", LogSessionMessage.SelectedGrade({ grade }))
              .children(grade),
          ),
        ),
        h.div.class("row").attr("role", "group").attr("aria-label", "Outcome").children(
          ...OUTCOMES.map((outcome) =>
            h.button
              .key(outcome)
              .class("chip")
              .attr("aria-pressed", `${model.outcome === outcome}`)
              .on("click", LogSessionMessage.SelectedOutcome({ outcome }))
              .children(OUTCOME_LABELS[outcome]),
          ),
        ),
        h.div.class("stepper").children(
          h.span.class("muted").children("Attempts"),
          h.button
            .attr("aria-label", "Fewer attempts")
            .disabled(model.attempts <= (model.outcome === "Send" ? 2 : 1))
            .on("click", LogSessionMessage.ClickedFewerAttempts())
            .children("−"),
          h.output.attr("aria-label", "Attempts").children(String(model.attempts)),
          h.button
            .attr("aria-label", "More attempts")
            .on("click", LogSessionMessage.ClickedMoreAttempts())
            .children("+"),
        ),
        h.div.class("row").attr("role", "group").attr("aria-label", "Styles").children(
          ...STYLES.map((style) =>
            h.button
              .key(style)
              .class("chip")
              .attr("aria-pressed", `${model.styles.includes(style)}`)
              .on("click", LogSessionMessage.ToggledStyle({ style }))
              .children(style),
          ),
        ),
        h.button
          .class("primary wide")
          .disabled(invalid !== null)
          .on("click", LogSessionMessage.ClickedLogProblem())
          .children(`Log ${model.grade} ${OUTCOME_LABELS[model.outcome].toLowerCase()}`),
        model.error !== null && h.p.attr("role", "alert").children(model.error),
      ),
      h.div.class("card stack").children(
        h.div.class("row spread").children(
          h.h2("This session"),
          h.span.class("muted").children(`${problems.length} problems · ${sends} sends`),
        ),
        problems.length === 0
          ? h.p.class("muted").children("Nothing logged yet.")
          : h.ul.class("list").attr("aria-label", "Logged problems").children(
              ...problems.toReversed().map((problem) => problemRow(h, problem)),
            ),
      ),
      model.finishing
        ? h.form.class("card stack").on("submit", LogSessionMessage.ClickedSaveFinish()).children(
            h.h2("Finish session"),
            h.label.children(
              "How hard was it? (RPE 1-10)",
              h.select
                .value(String(model.rpe))
                .on("change", ({ value }) => LogSessionMessage.SelectedRpe({ rpe: Number(value) }))
                .children(
                  ...Array.from({ length: 10 }, (_, i) =>
                    h.option.key(String(i + 1)).attr("value", String(i + 1)).children(String(i + 1)),
                  ),
                ),
            ),
            h.label.children(
              "Notes",
              h.textarea
                .attr("rows", "3")
                .value(model.notes)
                .on("input", ({ value }) => LogSessionMessage.UpdatedNotes({ notes: value })),
            ),
            h.div.class("row").children(
              h.button.class("primary").attr("type", "submit").children("Save session"),
              h.button.attr("type", "button").on("click", LogSessionMessage.ClickedCancelFinish()).children("Keep climbing"),
            ),
          )
        : h.button.class("wide").on("click", LogSessionMessage.ClickedFinish()).children("Finish session"),
    )
  },
})
