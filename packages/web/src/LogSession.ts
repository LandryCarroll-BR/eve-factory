import { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import { attemptsProblem, Outcome, Problem, ProblemId, Style } from "@climb/domain/ClimbSession/Problem"
import { GRADES, Grade, gradeIndex, offset } from "@climb/domain/Grade"
import type { Circuit } from "@climb/domain/ClimbSession/Circuit"
import { circuitBand, Phase, WORKOUTS, Workout, WorkoutType } from "@climb/domain/Training/Periodization"
import type { Video } from "@climb/domain/ClimbSession/Video"
import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import { Command, Subscription, UiSchema, View } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { Button, Dialog, Form, makeToggleGroup, Progress } from "effect/ui/kit"
import { Clips, deleteVideoFiles } from "./Clips.ts"
import { ClimbingUI } from "./Climbing.ts"
import { describeFailure, phaseBadge, phaseClass, workoutTitle } from "./format.ts"
import { AppSelect, Disclosure, itemsOf, TextAreaField } from "./kit.ts"
import { RestStore } from "./rest.ts"
import {
  bandGrades,
  clock,
  type Guide,
  GUIDES,
  guidedId,
  guidedProblems,
  lap,
  nextIndex,
  roundsProgress,
  spread,
} from "./Guide.ts"

const GradeGroup = makeToggleGroup({ value: Grade })
const OutcomeGroup = makeToggleGroup({ value: Outcome })
const StyleGroup = makeToggleGroup({ value: Style })

const STYLES = Style.literals
const OUTCOMES = Outcome.literals

export const LogSessionMessage = UiSchema.TaggedEnum({
  SelectedGrade: { grade: Grade },
  ClickedFewerAttempts: {},
  ClickedMoreAttempts: {},
  SelectedOutcome: { outcome: Outcome },
  SelectedStyles: { styles: Schema.Array(Style) },
  ClickedLogProblem: {},
  SucceededLogProblem: { grade: Grade, outcome: Outcome },
  /** The removed problem's videos went with it: their files are deleted next. */
  SucceededRemoveProblem: { videoIds: Schema.Array(Schema.String) },
  ClickedRemoveProblem: { problemId: ProblemId, videoIds: Schema.Array(Schema.String) },
  DeletedVideoFiles: {},
  ClickedFinish: {},
  RequestedCloseSheet: {},
  RequestedCloseFinish: {},
  OpenedSheet: {},
  SelectedRpe: { rpe: Schema.Int },
  UpdatedNotes: { notes: Schema.String },
  ClickedSaveFinish: {},
  ToggledHow: { open: Schema.Boolean },
  ToggledDrawer: { open: Schema.Boolean },
  SucceededFinish: {},
  FailedCommand: { reason: Schema.String },
  // Guided workouts
  ClickedGuided: { problem: Problem, rest: Schema.Int, fresh: Schema.Boolean },
  SucceededGuided: {},
  /** A 4x4's grades after a nudge to one of them. */
  NudgedPick: { picks: Schema.Array(Grade) },
  SelectedGuideGrade: { grade: Grade },
  ClickedNextProblem: {},
  /** The time now (epoch ms): the countdown catches up to it. */
  Ticked: { now: Schema.Finite },
  /** A rest began, kept so it outlives the page. */
  StartedRest: { ends: Schema.Finite, total: Schema.Int },
  /** On mount: the rest kept from before a reload or the app being closed, if any. */
  RestoredRest: { ends: Schema.NullOr(Schema.Finite), total: Schema.Int, now: Schema.Finite },
  /** The page was hidden or shown again, as when switching apps or locking the phone. */
  ChangedVisibility: { visible: Schema.Boolean },
  SavedRest: {},
  ClickedMoreRest: {},
  ClickedSkipRest: {},
  // Circuits
  ClickedAddCircuit: {},
  SelectedCircuit: { type: WorkoutType },
  SucceededAddCircuit: {},
  RequestedCloseCircuit: {},
})
export type LogSessionMessage = typeof LogSessionMessage.Type

export const LogSessionEvents = UiSchema.TaggedEnum({
  Finished: {},
  /** The sheet for another problem asks to close. */
  ClosedSheet: {},
  RequestedFinish: {},
  ClosedFinish: {},
  RequestedCircuit: {},
  ClosedCircuitSheet: {},
})

export const LogSessionModel = Schema.Struct({
  grade: Grade,
  attempts: Schema.Int,
  outcome: Outcome,
  styles: Schema.Array(Style),
  /** How many problems this screen has logged, for the next problem id. */
  logged: Schema.Int,
  rpe: Schema.Int,
  notes: Schema.String,
  error: Schema.NullOr(Schema.String),
  /**
   * A 4x4's grades, for the problems not logged yet. Empty until one is
   * nudged: the planned workout's spread stands in (see `picksOf`).
   */
  picks: Schema.Array(Grade),
  /**
   * The grade of the next new problem in an attempts or count workout, or
   * `null` for the planned workout's default (see `guideGradeOf`).
   */
  guideGrade: Schema.NullOr(Grade),
  /** In an attempts workout, start a new problem instead of the last one. */
  fresh: Schema.Boolean,
  /** Seconds of rest left, as shown; the timer runs while this is above 0. */
  restLeft: Schema.Int,
  /**
   * When the rest ends (epoch ms), or `null` until the clock is read. The
   * countdown is worked out from it, not from ticks, so it stays right while
   * the page is hidden and the browser holds its timers back.
   */
  restEnds: Schema.NullOr(Schema.Finite),
  /** How long the current rest is in all, for the countdown ring. */
  restTotal: Schema.Int,
  /** The rest ran out: time for the next go. */
  rested: Schema.Boolean,
  /** What the last log did, until the next action. */
  status: Schema.NullOr(Schema.String),
  /** The guided workout's how-to is open. */
  howOpen: Schema.Boolean,
  /** A guided session's list of logged problems is open. */
  drawerOpen: Schema.Boolean,
})
export type LogSessionModel = typeof LogSessionModel.Type

/** A flash takes one attempt and a send at least two; keep the count in step with the outcome. */
const fitAttempts = (outcome: Outcome, attempts: number): number =>
  outcome === "Flash" ? 1 : outcome === "Send" ? Math.max(2, attempts) : Math.max(1, attempts)

const OUTCOME_LABELS: Record<Outcome, string> = { Flash: "Flash", Send: "Sent", Project: "Project" }

/** Delete a removed problem's video files. */
const DeleteProblemVideos = Command.make(
  "climb/DeleteProblemVideos",
  { args: { sessionId: Schema.String, videoIds: Schema.Array(Schema.String) } },
  ({ sessionId, videoIds }) => deleteVideoFiles(sessionId, videoIds).pipe(Effect.as(LogSessionMessage.DeletedVideoFiles())),
)

const problemRow = (h: Html.H<LogSessionMessage>, sessionId: ClimbSessionId, problem: Problem, videos: ReadonlyArray<Video>) => {
  const label = `${problem.grade} ${OUTCOME_LABELS[problem.outcome].toLowerCase()}`
  return h.li.key(problem.problemId).class("problem").children(
    h.div.class("row").children(
      h.span.class("grade").children(problem.grade),
      h.span.class(`outcome-${problem.outcome.toLowerCase()}`).children(OUTCOME_LABELS[problem.outcome]),
      h.span.class("muted").children(
        `${problem.attempts} ${problem.attempts === 1 ? "try" : "tries"}`,
        problem.styles.length > 0 ? ` · ${problem.styles.join(", ")}` : "",
      ),
    ),
    // Its ⋯ menu adds a video or removes the problem; its clips show below.
    Clips(h, {
      key: `clips:${problem.problemId}`,
      props: { sessionId, problemId: problem.problemId, videos, label, removable: true },
      onEmit: {
        RequestedRemoveProblem: () =>
          LogSessionMessage.ClickedRemoveProblem({ problemId: problem.problemId, videoIds: videos.map((v) => v.videoId) }),
      },
    }),
  )
}

/** The videos of one problem, or of the whole session when `problemId` is null. */
export const videosOf = (videos: ReadonlyArray<Video>, problemId: ProblemId | null): ReadonlyArray<Video> =>
  videos.filter((v) => (v.problemId ?? null) === problemId)

type H = Html.H<LogSessionMessage>

/** The planned workout a session carries out, with the phase of its week. */
export const PlannedSession = Schema.Struct({
  workout: Workout,
  phase: Phase,
  /** The cycle's baseline grade, to band a circuit added to the session. */
  baseline: Grade,
})
export type PlannedSession = typeof PlannedSession.Type

/** What a circuit guides: a workout type on a grade band. The planned workout is one, and so is each added circuit. */
type Target = Pick<Workout, "type" | "low" | "high">

const band = (workout: Target) => (workout.low === workout.high ? workout.low : `${workout.low}–${workout.high}`)

/** The grade one step easier or harder, kept within a step of the planned band. */
const step = (workout: Target, grade: Grade, by: number): Grade => {
  const next = offset(grade, by)
  const lowest = offset(workout.low, -1)
  const highest = offset(workout.high, 1)
  return gradeIndex(next) < gradeIndex(lowest) ? lowest : gradeIndex(next) > gradeIndex(highest) ? highest : next
}

/**
 * A 4x4's grades: the ones nudged, or else spread across the planned band.
 * Read from the props, not set at init: a session started from Today mounts
 * before the dashboard knows which workout it carries out.
 */
const picksOf = (model: LogSessionModel, workout: Target): ReadonlyArray<Grade> => {
  const guide = GUIDES[workout.type]
  return model.picks.length > 0 || guide.shape !== "Rounds" ? model.picks : spread(workout.low, workout.high, guide.problems)
}

/** The next new problem's grade: the one picked, or the top of the band for attempts and the bottom for a count. */
const guideGradeOf = (model: LogSessionModel, workout: Target): Grade =>
  model.guideGrade ?? (GUIDES[workout.type].shape === "Attempts" ? workout.high : workout.low)

type Content = View.Content<LogSessionMessage>

/** The next go: what Sent and Fell log, and the rest that follows. */
interface Go {
  readonly problem: (sent: boolean) => Problem
  readonly rest: number
  readonly freshAfterSend: boolean
}

/**
 * Where a guided workout stands, whatever its shape. The stage shows one
 * thing at a time: the next go, the rest before it, or the end.
 */
interface Step {
  /** Beside the progress bar, such as `Round 2/4`. */
  readonly label: string
  /** The progress bar: one segment per round, problem or attempt, each filled 0 to 1. Empty for no bar. */
  readonly segments: ReadonlyArray<number>
  /** The middle of the stage: the grade to climb, or the grades to pick from. */
  readonly focus: ReadonlyArray<Content | false | null>
  /** Under the rest timer. */
  readonly upNext: string
  /** The next go, or `null` when there is nothing left to climb. */
  readonly go: Go | null
  readonly summary: string
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const sentCount = (problems: ReadonlyArray<Problem>) => problems.filter((p) => p.outcome !== "Project").length

const filled = (count: number, done: number) => Array.from({ length: count }, (_, i) => (i < done ? 1 : 0))

const roundsStep = (
  h: H,
  model: LogSessionModel,
  sessionId: ClimbSessionId,
  circuit: number,
  workout: Target,
  guide: Extract<Guide, { shape: "Rounds" }>,
  problems: ReadonlyArray<Problem>,
): Step => {
  const { done, next, laps } = roundsProgress(guide, sessionId, circuit, problems)
  const guided = guidedProblems(sessionId, circuit, problems)
  const byId = new Map(guided.map((p) => [p.problemId, p]))
  const picks = picksOf(model, workout)
  const gradeOf = (i: number) => byId.get(guidedId(sessionId, circuit, i))?.grade ?? picks[i] ?? workout.low
  const nudge = (index: number, by: number) =>
    LogSessionMessage.NudgedPick({ picks: picks.map((grade, i) => (i === index ? step(workout, grade, by) : grade)) })
  // The round under way fills as its problems are climbed.
  const segments = Array.from({ length: guide.rounds }, (_, r) =>
    r < done ? 1 : r > done ? 0 : laps.filter((n) => n > done).length / guide.problems)
  if (next === null) {
    return {
      label: `${guide.rounds}/${guide.rounds}`,
      segments,
      focus: [],
      upNext: "",
      go: null,
      summary: `${plural(guided.reduce((n, p) => n + p.attempts, 0), "lap")} · ${sentCount(guided)} sent`,
    }
  }
  const id = guidedId(sessionId, circuit, next)
  const unlogged = byId.get(id) === undefined
  const after = laps.flatMap((n, i) => (i !== next && n === done ? [i] : []))
  const roundEnds = after.length === 0 && done < guide.rounds - 1
  return {
    label: `Round ${done + 1}/${guide.rounds}`,
    segments,
    focus: [
      h.div.class("focus-grade").children(
        unlogged && Button(h, { onPress: nudge(next, -1) })
          .class("nudge").attr("aria-label", `Easier problem ${next + 1}`).children("−"),
        h.strong.class("stage-grade").children(gradeOf(next)),
        unlogged && Button(h, { onPress: nudge(next, 1) })
          .class("nudge").attr("aria-label", `Harder problem ${next + 1}`).children("+"),
      ),
      h.ol.class("lap-strip").attr("aria-label", "Problems").children(
        ...Array.from({ length: guide.problems }, (_, i) => {
          const logged = byId.get(guidedId(sessionId, circuit, i))
          return h.li.key(String(i)).class("lap", next === i && "current").attr("aria-label", `Problem ${i + 1}`).children(
            h.span.class("lap-grade").children(gradeOf(i)),
            // One pip per round: filled once sent, ringed for a lap without the send.
            h.span.class("pips").attr("aria-hidden", "true").children(
              ...Array.from({ length: guide.rounds }, (_, r) =>
                h.span.key(String(r)).class(
                  "pip",
                  logged !== undefined && r < logged.attempts && (logged.outcome === "Project" ? "fell" : "sent"),
                )),
            ),
            logged !== undefined &&
              h.span.class("sr-only").children(`${plural(logged.attempts, "lap")}${logged.outcome === "Project" ? "" : " · sent"}`),
          )
        }),
      ),
    ],
    upNext: `#${next + 1} ${gradeOf(next)}`,
    go: {
      problem: (sent) => lap(byId.get(id), id, gradeOf(next), sent, circuit),
      rest: roundEnds ? guide.rest : 0,
      freshAfterSend: false,
    },
    summary: "",
  }
}

const bandChips = (h: H, model: LogSessionModel, workout: Target) => {
  const grades = bandGrades(offset(workout.low, -1), offset(workout.high, 1))
  return GradeGroup(h, {
    key: "guide-grade",
    props: { items: grades.map((value) => ({ value })), value: [guideGradeOf(model, workout)] },
    onEmit: ({ value }) => LogSessionMessage.SelectedGuideGrade({ grade: value[0] ?? guideGradeOf(model, workout) }),
    view: (group) =>
      group.root(h.div.class("grades band").attr("aria-label", "Grade")).children(
        ...grades.map((value) => group.item({ element: h.button.key(value).class("chip"), value }).children(value)),
      ),
  })
}

const attemptsStep = (
  h: H,
  model: LogSessionModel,
  sessionId: ClimbSessionId,
  circuit: number,
  workout: Target,
  guide: Extract<Guide, { shape: "Attempts" }>,
  problems: ReadonlyArray<Problem>,
): Step => {
  const guided = guidedProblems(sessionId, circuit, problems)
  const last = guided.at(-1)
  const working = last !== undefined && last.outcome === "Project" && !model.fresh ? last : undefined
  const total = guided.reduce((n, p) => n + p.attempts, 0)
  const id = working?.problemId ?? guidedId(sessionId, circuit, nextIndex(sessionId, circuit, problems))
  const late = guide.late !== undefined && total >= guide.late.after
  return {
    label: working === undefined ? `Problem ${guided.length + 1}` : `Attempt ${working.attempts + 1}`,
    // A workout with a point to stop at fills toward it; projecting has none.
    segments: guide.late === undefined ? [] : filled(guide.late.after, total),
    focus: [
      working === undefined
        ? bandChips(h, model, workout)
        : h.strong.class("stage-grade").children(working.grade),
      late && h.p.class("reached").children(guide.late!.cue),
      working !== undefined &&
        Button(h, { onPress: LogSessionMessage.ClickedNextProblem() }).class("link").children("New problem"),
    ],
    upNext: working === undefined ? "New problem" : `Attempt ${working.attempts + 1} · ${working.grade}`,
    go: { problem: (sent) => lap(working, id, working?.grade ?? guideGradeOf(model, workout), sent, circuit), rest: guide.rest, freshAfterSend: true },
    summary: "",
  }
}

const countStep = (
  h: H,
  model: LogSessionModel,
  sessionId: ClimbSessionId,
  circuit: number,
  workout: Target,
  guide: Extract<Guide, { shape: "Count" }>,
  problems: ReadonlyArray<Problem>,
): Step => {
  const guided = guidedProblems(sessionId, circuit, problems)
  const id = guidedId(sessionId, circuit, nextIndex(sessionId, circuit, problems))
  // Once the target is reached the circuit is done: its end actions take the place of Fell and Sent.
  if (guided.length >= guide.target) {
    return {
      label: `${guided.length}/${guide.target}`,
      segments: filled(guide.target, guided.length),
      focus: [],
      upNext: "",
      go: null,
      summary: `${plural(guided.length, "problem")} · ${sentCount(guided)} sent`,
    }
  }
  return {
    label: `${guided.length}/${guide.target}`,
    segments: filled(guide.target, guided.length),
    focus: [bandChips(h, model, workout)],
    upNext: "",
    go: { problem: (sent) => lap(undefined, id, guideGradeOf(model, workout), sent, circuit), rest: 0, freshAfterSend: false },
    summary: "",
  }
}

/** Whether a guided workout has done what it set out to. */
const complete = (guide: Guide, sessionId: ClimbSessionId, circuit: number, problems: ReadonlyArray<Problem>): boolean =>
  guide.shape === "Rounds"
    ? roundsProgress(guide, sessionId, circuit, problems).next === null
    : guide.shape === "Count"
      ? guidedProblems(sessionId, circuit, problems).length >= guide.target
      : false

const RING = 2 * Math.PI * 54

const restStage = (h: H, model: LogSessionModel, upNext: string) =>
  h.div.class("stage rest-stage").children(
    h.div.class("ring").attr("role", "timer").attr("aria-label", "Rest").children(
      h.svg.attrs({ viewBox: "0 0 120 120", "aria-hidden": "true" }).children(
        h.circle.class("ring-track").attrs({ cx: "60", cy: "60", r: "54" }),
        h.circle.class("ring-left").attrs({ cx: "60", cy: "60", r: "54" }).style({
          strokeDasharray: `${RING}`,
          strokeDashoffset: `${RING * (1 - model.restLeft / Math.max(model.restTotal, model.restLeft, 1))}`,
        }),
      ),
      h.strong.class("clock").children(clock(model.restLeft)),
    ),
    upNext !== "" && h.p.class("up-next").children("Next ", h.strong.children(upNext)),
    h.div.class("row rest-actions").children(
      Button(h, { onPress: LogSessionMessage.ClickedMoreRest() }).children("+30s"),
      Button(h, { onPress: LogSessionMessage.ClickedSkipRest() }).children("Skip"),
    ),
  )

const climbStage = (h: H, model: LogSessionModel, s: Step) =>
  h.div.class("stage").children(
    model.rested && h.p.class("go").attr("role", "status").children("Go!"),
    ...s.focus,
  )

const doneStage = (h: H, model: LogSessionModel, s: Step) =>
  h.div.class("stage done-stage").children(
    h.p.attr("role", "status").class("done-title").children("Workout done"),
    s.summary !== "" && h.p.class("muted").children(s.summary),
    endActions(h),
  )

/** Once a workout is done: keep going with another circuit, or finish. */
const endActions = (h: H) =>
  h.div.class("row actions end-actions").children(
    Button(h, { onPress: LogSessionMessage.ClickedAddCircuit() }).children("Add a circuit"),
    Button(h, { onPress: LogSessionMessage.ClickedFinish() }).class("primary").children("Finish session"),
  )

/** Fell and Sent for the next go, kept in thumb reach. */
const actionBar = (h: H, go: Go) =>
  h.div.class("action-bar").children(
    Button(h, { onPress: LogSessionMessage.ClickedGuided({ problem: go.problem(false), rest: go.rest, fresh: false }) })
      .class("fell").children("Fell"),
    Button(h, { onPress: LogSessionMessage.ClickedGuided({ problem: go.problem(true), rest: go.rest, fresh: go.freshAfterSend }) })
      .class("primary sent").children("Sent"),
  )

/**
 * Progress as segments, like the plan's phase bar: a kit `Progress`, so a
 * screen reader hears how far along the step is.
 */
const progressBar = (h: H, s: Step) =>
  h.div.class("progress").children(
    h.h3.class("progress-label").children(s.label),
    s.segments.length > 0 &&
      Progress(h, {
        props: { value: s.segments.reduce((sum, fill) => sum + fill, 0), max: s.segments.length },
        view: (progress) =>
          // A progress bar's children are presentational, so the heading stays outside it.
          progress.root(h.div.class("segments").attr("aria-label", s.label)).children(
            ...s.segments.map((fill, i) => h.span.key(String(i)).class("segment").style({ "--fill": `${Math.round(fill * 100)}%` })),
          ),
      }),
  )

/** The circuits so far, before the one under way, each marked once it is done. */
const earlierCircuits = (h: H, sessionId: ClimbSessionId, targets: ReadonlyArray<Target>, problems: ReadonlyArray<Problem>) =>
  h.ol.class("circuits").attr("aria-label", "Earlier circuits").children(
    ...targets.slice(0, -1).map((target, circuit) => {
      const done = complete(GUIDES[target.type], sessionId, circuit, problems)
      const logged = guidedProblems(sessionId, circuit, problems).length
      return h.li.key(String(circuit)).class("circuit", done && "done").children(
        workoutTitle(target.type),
        done ? " ✓" : h.span.class("muted").children(` · ${plural(logged, "problem")}`),
      )
    }),
  )

const guidedCard = (
  h: H,
  model: LogSessionModel,
  sessionId: ClimbSessionId,
  planned: PlannedSession,
  circuits: ReadonlyArray<Circuit>,
  problems: ReadonlyArray<Problem>,
  sheetOpen: boolean,
) => {
  const { phase } = planned
  // The planned workout is circuit 0; the last circuit added is the one under way.
  const targets: ReadonlyArray<Target> = [planned.workout, ...circuits]
  const circuit = targets.length - 1
  const workout = targets[circuit]!
  const guide = GUIDES[workout.type]
  const s = guide.shape === "Rounds"
    ? roundsStep(h, model, sessionId, circuit, workout, guide, problems)
    : guide.shape === "Attempts"
      ? attemptsStep(h, model, sessionId, circuit, workout, guide, problems)
      : countStep(h, model, sessionId, circuit, workout, guide, problems)
  const resting = model.restLeft > 0
  return h.section.class("card guided", phaseClass(phase)).attr("aria-label", "Workout").children(
    h.div.class("how-head").children(
      h.h2(workoutTitle(workout.type)),
      Disclosure(h, {
        key: "how",
        open: model.howOpen,
        onToggle: (open) => LogSessionMessage.ToggledHow({ open }),
        className: "how",
        summary: [
          h.span.class("band-label").attr("title", "Planned grades").children(band(workout)),
          phaseBadge(h, phase),
          h.span.class("how-icon").attr("aria-hidden", "true").children("i"),
          h.span.class("sr-only").children("How to do it"),
        ],
        panel: [h.p.class("cue").children(guide.cue)],
      }),
    ),
    targets.length > 1 && earlierCircuits(h, sessionId, targets, problems),
    progressBar(h, s),
    resting ? restStage(h, model, s.upNext) : s.go === null ? doneStage(h, model, s) : climbStage(h, model, s),
    !resting && s.go !== null && actionBar(h, s.go),
    // While a sheet is open, its own form shows the error.
    !sheetOpen && model.error !== null && h.p.attr("role", "alert").children(model.error),
  )
}

/** The workouts a circuit can be, the one under way first ("Another 4x4s"), each with its band. */
const circuitChoices = (h: H, planned: PlannedSession, current: WorkoutType) =>
  h.ul.class("list circuit-choices").attr("aria-label", "Circuits").children(
    ...[current, ...WorkoutType.literals.filter((type) => type !== current)].map((type) => {
      const { low, high } = circuitBand(type, planned.phase, planned.baseline)
      return h.li.key(type).children(
        Button(h, { onPress: LogSessionMessage.SelectedCircuit({ type }) }).class("choice").children(
          h.span.class("choice-title").children(type === current ? `Another ${workoutTitle(type)}` : workoutTitle(type)),
          h.span.class("band-label").children(band({ type, low, high })),
          h.span.class("muted choice-blurb").children(WORKOUTS[type].description),
        ),
      )
    }),
  )

/** The form's fields and its Log button, with Cancel beside it in a sheet. */
const logFields = (h: H, model: LogSessionModel, cancel?: Content) => {
  const invalid = attemptsProblem(model.outcome, model.attempts)
  const log = Button(h, { props: { disabled: invalid !== null }, onPress: LogSessionMessage.ClickedLogProblem() })
    .class("primary", cancel === undefined && "wide")
    .children(`Log ${model.grade} ${OUTCOME_LABELS[model.outcome].toLowerCase()}`)
  return [
    GradeGroup(h, {
      key: "grade",
      props: {
        items: GRADES.map((value) => ({ value })),
        value: [model.grade],
      },
      onEmit: ({ value }) => LogSessionMessage.SelectedGrade({ grade: value[0] ?? model.grade }),
      view: (group) =>
        group.root(h.div.class("grades").attr("aria-label", "Grade")).children(
          ...GRADES.map((value) =>
            group.item({ element: h.button.key(value).class("chip"), value }).children(value),
          ),
        ),
    }),
    OutcomeGroup(h, {
      key: "outcome",
      props: {
        items: OUTCOMES.map((value) => ({ value })),
        value: [model.outcome],
      },
      onEmit: ({ value }) => LogSessionMessage.SelectedOutcome({ outcome: value[0] ?? model.outcome }),
      view: (group) =>
        group.root(h.div.class("outcomes").attr("aria-label", "Outcome")).children(
          ...OUTCOMES.map((value) =>
            group.item({ element: h.button.key(value).class("chip"), value }).children(OUTCOME_LABELS[value]),
          ),
        ),
    }),
    h.div.class("stepper").children(
      h.span.class("muted").children("Attempts"),
      Button(h, {
        props: { disabled: model.attempts <= (model.outcome === "Send" ? 2 : 1) },
        onPress: LogSessionMessage.ClickedFewerAttempts(),
      })
        .attr("aria-label", "Fewer attempts").children("−"),
      h.output.attr("aria-label", "Attempts").children(String(model.attempts)),
      Button(h, { onPress: LogSessionMessage.ClickedMoreAttempts() })
        .attr("aria-label", "More attempts").children("+"),
    ),
    h.span.class("caption").children("Styles (optional)"),
    StyleGroup(h, {
      key: "styles",
      props: {
        items: STYLES.map((value) => ({ value })),
        value: model.styles,
        multiple: true,
      },
      onEmit: ({ value }) => LogSessionMessage.SelectedStyles({ styles: value }),
      view: (group) =>
        group.root(h.div.class("row styles").attr("aria-label", "Styles")).children(
          ...STYLES.map((value) =>
            group.item({ element: h.button.key(value).class("chip"), value }).children(value),
          ),
        ),
    }),
    model.error !== null && h.p.attr("role", "alert").children(model.error),
    cancel === undefined ? log : h.div.class("row actions").children(cancel, log),
  ]
}

const logForm = (h: H, model: LogSessionModel, title: string) =>
  h.div.class("card stack").attr("aria-label", title).children(h.h2(title), ...logFields(h, model))

/** A bottom sheet the parent opens and closes. */
const sheet = (
  h: H,
  key: string,
  open: boolean,
  onClose: LogSessionMessage,
  title: string,
  closeLabel: string,
  body: (close: Content) => ReadonlyArray<Content | false | null>,
) =>
  Dialog(h, {
    key,
    props: { open },
    onEmit: { RequestedOpen: () => undefined, RequestedClose: () => onClose, Settled: () => undefined },
    view: (dialog) =>
      h.div.children(
        dialog.portal(h.div)?.children(
          dialog.backdrop(h.div.class("backdrop")),
          dialog.viewport(h.div.class("sheet-viewport")).children(
            dialog.popup(h.div.class("sheet stack")).children(
              dialog.title(h.h2).children(title),
              ...body(Button(h, { element: dialog.close(h.button) }).children(closeLabel)),
            ),
          ),
        ),
      ),
  })

/** Read the clock, keep the rest, and say when it ends. */
const StartRest = Command.make(
  "climb/StartRest",
  { args: { sessionId: Schema.String, seconds: Schema.Int } },
  ({ sessionId, seconds }) =>
    Effect.gen(function* () {
      const ends = (yield* Clock.currentTimeMillis) + seconds * 1000
      yield* (yield* RestStore).save(sessionId, { ends, total: seconds })
      return LogSessionMessage.StartedRest({ ends, total: seconds })
    }),
)

/** Keep a rest that changed, such as after +30s. */
const SaveRest = Command.make(
  "climb/SaveRest",
  { args: { sessionId: Schema.String, ends: Schema.Finite, total: Schema.Int } },
  ({ sessionId, ends, total }) =>
    Effect.gen(function* () {
      yield* (yield* RestStore).save(sessionId, { ends, total })
      return LogSessionMessage.SavedRest()
    }),
)

/** Forget a rest that ended, was skipped, or no longer applies. */
const ClearRest = Command.make(
  "climb/ClearRest",
  { args: { sessionId: Schema.String } },
  ({ sessionId }) =>
    Effect.gen(function* () {
      yield* (yield* RestStore).clear(sessionId)
      return LogSessionMessage.SavedRest()
    }),
)

/** On mount: pick up a rest kept from before. */
const LoadRest = Command.make(
  "climb/LoadRest",
  { args: { sessionId: Schema.String } },
  ({ sessionId }) =>
    Effect.gen(function* () {
      const kept = yield* (yield* RestStore).load(sessionId)
      const now = yield* Clock.currentTimeMillis
      return Option.match(kept, {
        onNone: () => LogSessionMessage.RestoredRest({ ends: null, total: 0, now }),
        onSome: ({ ends, total }) => LogSessionMessage.RestoredRest({ ends, total, now }),
      })
    }),
)

/** The time now, to catch the countdown up at once. */
const ReadClock = Command.make(
  "climb/ReadClock",
  { args: {} },
  () => Effect.map(Clock.currentTimeMillis, (now) => LogSessionMessage.Ticked({ now })),
)

/** Whole seconds left until `ends`, rounded up so `0:00` never shows while resting. */
const secondsLeft = (ends: number, now: number) => Math.max(0, Math.ceil((ends - now) / 1000))

const failed = (failure: Parameters<typeof describeFailure>[0]) => LogSessionMessage.FailedCommand({ reason: describeFailure(failure) })

/**
 * Log a session problem by problem. A session that carries out a planned
 * workout is guided through it (4x4 rounds, attempts with rest, or a count
 * toward a target), with the generic form one tap away; any other session
 * gets the generic form: tap a grade, set the attempts and the outcome, add
 * styles, then Log. The list below follows the session live.
 */
export const LogSession = Html.component({
  name: "LogSession",
  props: Schema.Struct({
    sessionId: ClimbSessionId,
    seed: Schema.String,
    planned: Schema.NullOr(PlannedSession),
    /** The sheet for a problem outside the guided workout is open. */
    sheet: Schema.Boolean,
    /** The sheet that finishes the session is open. */
    finishing: Schema.Boolean,
    /** The sheet that adds a circuit is open. */
    circuitSheet: Schema.Boolean,
  }),
  model: LogSessionModel,
  message: LogSessionMessage,
  events: LogSessionEvents,
  queries: {
    detail: { query: ClimbingUI.ClimbSessionDetail, args: ({ props }) => ({ key: props.sessionId }) },
  },
}).make({
  init: ($) => {
    const workout = $.props.planned?.workout
    return $.set({
      grade: workout?.low ?? "V3",
      attempts: 1,
      outcome: "Flash",
      styles: [],
      logged: 0,
      rpe: 7,
      notes: "",
      error: null,
      picks: [],
      guideGrade: null,
      fresh: false,
      restLeft: 0,
      restEnds: null,
      restTotal: 0,
      rested: false,
      status: null,
      howOpen: false,
      drawerOpen: false,
    }).run(
      // A rest running when the app was closed or reloaded carries on. Back and
      // forward restore the Model, rest included, so they skip this.
      LoadRest.make({ sessionId: $.props.sessionId }).pipe(Command.skipOnRestore),
    )
  },
  // A menu action opening a sheet is the next action: the last status goes.
  onPropsChange: (props, previous) =>
    (props.sheet && !previous.sheet) || (props.finishing && !previous.finishing) ||
      (props.circuitSheet && !previous.circuitSheet)
      ? LogSessionMessage.OpenedSheet()
      : undefined,
  subscriptions: ({ model }) => [
    // Stream.tick fires once at once; the first second of rest starts after it.
    // Each tick reads the clock, so a tick held back while the page was hidden
    // still lands on the right time.
    model.restEnds !== null &&
      Subscription.make(
        "rest",
        Stream.tick("1 second").pipe(
          Stream.drop(1),
          Stream.mapEffect(() => Clock.currentTimeMillis),
          Stream.map((now) => LogSessionMessage.Ticked({ now })),
        ),
      ),
    // Back from another app: catch up now, not at the next tick.
    model.restEnds !== null &&
      HtmlSubscription.onVisibility((visible) => LogSessionMessage.ChangedVisibility({ visible })),
  ],
  update: {
    SelectedGrade: ($, { grade }) => $.evolve({ grade, status: null }),
    ClickedFewerAttempts: ($) => $.evolve({ attempts: fitAttempts($.model.outcome, $.model.attempts - 1), status: null }),
    ClickedMoreAttempts: ($) => {
      // More than one attempt can't be a flash.
      const outcome = $.model.outcome === "Flash" ? "Send" : $.model.outcome
      return $.evolve({ outcome, attempts: fitAttempts(outcome, $.model.attempts + 1), status: null })
    },
    SelectedOutcome: ($, { outcome }) => $.evolve({ outcome, attempts: fitAttempts(outcome, $.model.attempts), status: null }),
    SelectedStyles: ($, { styles }) => $.evolve({ styles, status: null }),
    ClickedLogProblem: ($) => {
      const problem: Problem = {
        problemId: ProblemId.make(`${$.props.seed}:${$.model.logged}`),
        grade: $.model.grade,
        attempts: $.model.attempts,
        outcome: $.model.outcome,
        styles: $.model.styles,
      }
      const { grade, outcome } = problem
      return $.evolve({ logged: $.model.logged + 1, error: null, status: null }).run(
        ClimbingUI.LogProblem.make({ input: { sessionId: $.props.sessionId, problem } }).pipe(
          Command.match({ onSuccess: () => LogSessionMessage.SucceededLogProblem({ grade, outcome }), onFailure: failed }),
        ),
      )
    },
    // Ready for the next problem: keep the grade, reset the rest, and say what was logged.
    SucceededLogProblem: ($, { grade, outcome }) => {
      const next = $.evolve({
        attempts: 1,
        outcome: "Flash",
        styles: [],
        status: `Logged ${grade} · ${OUTCOME_LABELS[outcome].toLowerCase()}`,
      })
      return $.props.sheet ? next.emit(LogSessionEvents.ClosedSheet()) : next
    },
    ClickedRemoveProblem: ($, { problemId, videoIds }) =>
      $.evolve({ status: null }).run(
        ClimbingUI.RemoveProblem.make({ input: { sessionId: $.props.sessionId, problemId } }).pipe(
          Command.match({ onSuccess: () => LogSessionMessage.SucceededRemoveProblem({ videoIds }), onFailure: failed }),
        ),
      ),
    SucceededRemoveProblem: ($, { videoIds }) =>
      videoIds.length === 0 ? $.model : $.run(DeleteProblemVideos.make({ sessionId: $.props.sessionId, videoIds })),
    DeletedVideoFiles: ($) => $.model,
    ClickedFinish: ($) => $.evolve({ status: null }).emit(LogSessionEvents.RequestedFinish()),
    RequestedCloseSheet: ($) => $.evolve({ error: null }).emit(LogSessionEvents.ClosedSheet()),
    RequestedCloseFinish: ($) => $.emit(LogSessionEvents.ClosedFinish()),
    OpenedSheet: ($) => $.evolve({ status: null, error: null }),
    SelectedRpe: ($, { rpe }) => $.evolve({ rpe }),
    UpdatedNotes: ($, { notes }) => $.evolve({ notes }),
    ToggledHow: ($, { open }) => $.evolve({ howOpen: open }),
    ToggledDrawer: ($, { open }) => $.evolve({ drawerOpen: open }),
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
            onFailure: failed,
          }),
        ),
      ),
    SucceededFinish: ($) =>
      $.evolve({ restLeft: 0, restEnds: null }).run(ClearRest.make({ sessionId: $.props.sessionId })).emit(LogSessionEvents.Finished()),
    FailedCommand: ($, { reason }) => $.evolve({ error: reason }),
    // A guided go logs (or updates) its problem, then rests if the workout calls for it.
    // The countdown shows at once; it runs once StartRest has read the clock.
    ClickedGuided: ($, { problem, rest, fresh }) => {
      const sessionId = $.props.sessionId
      return $.evolve({ restLeft: rest, restEnds: null, restTotal: rest, rested: false, fresh, error: null, status: null })
        .run(
          ClimbingUI.LogProblem.make({ input: { sessionId, problem } }).pipe(
            Command.match({ onSuccess: () => LogSessionMessage.SucceededGuided(), onFailure: failed }),
          ),
        )
        .run(rest > 0 ? StartRest.make({ sessionId, seconds: rest }) : ClearRest.make({ sessionId }))
    },
    SucceededGuided: ($) => $.model,
    NudgedPick: ($, { picks }) => $.evolve({ picks, status: null }),
    SelectedGuideGrade: ($, { grade }) => $.evolve({ guideGrade: grade, status: null }),
    ClickedNextProblem: ($) => $.evolve({ fresh: true, status: null }),
    // A tick that lands after Skip finds no rest under way, and changes nothing.
    Ticked: ($, { now }) => {
      const ends = $.model.restEnds
      if (ends === null) return $.model
      const left = secondsLeft(ends, now)
      return left === 0
        ? $.evolve({ restLeft: 0, restEnds: null, rested: true }).run(ClearRest.make({ sessionId: $.props.sessionId }))
        : $.evolve({ restLeft: left })
    },
    // Skip or +30s before the clock was read leaves nothing to start.
    StartedRest: ($, { ends, total }) =>
      $.model.restLeft === 0
        ? $.run(ClearRest.make({ sessionId: $.props.sessionId }))
        : $.model.restLeft === total
          ? $.evolve({ restEnds: ends })
          : (() => {
            // +30s was pressed before the clock was read.
            const moved = ends + ($.model.restLeft - total) * 1000
            const restTotal = Math.max($.model.restTotal, total)
            return $.evolve({ restEnds: moved, restTotal })
              .run(SaveRest.make({ sessionId: $.props.sessionId, ends: moved, total: restTotal }))
          })(),
    RestoredRest: ($, { ends, total, now }) => {
      // A rest already under way on this screen wins over what was kept.
      if (ends === null || $.model.restEnds !== null || $.model.restLeft > 0) return $.model
      const left = secondsLeft(ends, now)
      return left === 0
        ? $.evolve({ rested: true }).run(ClearRest.make({ sessionId: $.props.sessionId }))
        : $.evolve({ restLeft: left, restEnds: ends, restTotal: Math.max(total, left), rested: false })
    },
    ChangedVisibility: ($, { visible }) => (visible && $.model.restEnds !== null ? $.run(ReadClock.make({})) : $.model),
    SavedRest: ($) => $.model,
    ClickedMoreRest: ($) => {
      const restLeft = $.model.restLeft + 30
      const restTotal = Math.max($.model.restTotal, restLeft)
      const ends = $.model.restEnds
      const next = $.evolve({ restLeft, restEnds: ends === null ? null : ends + 30_000, restTotal, status: null })
      return ends === null ? next : next.run(SaveRest.make({ sessionId: $.props.sessionId, ends: ends + 30_000, total: restTotal }))
    },
    ClickedSkipRest: ($) =>
      $.evolve({ restLeft: 0, restEnds: null, rested: false, status: null }).run(ClearRest.make({ sessionId: $.props.sessionId })),
    ClickedAddCircuit: ($) => $.evolve({ status: null }).emit(LogSessionEvents.RequestedCircuit()),
    SelectedCircuit: ($, { type }) => {
      const planned = $.props.planned
      if (planned === null) return $.model
      const circuit = { type, ...circuitBand(type, planned.phase, planned.baseline) }
      return $.evolve({ error: null, status: null }).run(
        ClimbingUI.AddCircuit.make({ input: { sessionId: $.props.sessionId, circuit } }).pipe(
          Command.match({ onSuccess: () => LogSessionMessage.SucceededAddCircuit(), onFailure: failed }),
        ),
      )
    },
    // A new circuit starts fresh: its own picks and grade, and no rest carried over.
    SucceededAddCircuit: ($) =>
      $.evolve({ picks: [], guideGrade: null, fresh: false, restLeft: 0, restEnds: null, restTotal: 0, rested: false })
        .run(ClearRest.make({ sessionId: $.props.sessionId }))
        .emit(LogSessionEvents.ClosedCircuitSheet()),
    RequestedCloseCircuit: ($) => $.evolve({ error: null }).emit(LogSessionEvents.ClosedCircuitSheet()),
  },
  view: (h, model) => {
    const detail = Option.flatMap(AsyncResult.value(h.queries.detail), (snapshot) => snapshot.state)
    const problems = Option.match(detail, { onNone: () => [], onSome: (d) => d.problems })
    const circuits = Option.match(detail, { onNone: () => [], onSome: (d) => d.circuits })
    const videos = Option.match(detail, { onNone: () => [], onSome: (d) => d.videos })
    const sends = problems.filter((p) => p.outcome !== "Project").length
    const planned = h.props.planned
    const list = problems.length === 0
      ? h.p.class("muted").children("Nothing logged yet.")
      : h.ul.class("list").attr("aria-label", "Logged problems").children(
          ...problems.toReversed().map((problem) => problemRow(h, h.props.sessionId, problem, videosOf(videos, problem.problemId))),
        )
    return h.div.class("stack").children(
      model.status !== null && h.p.class("status").attr("role", "status").children(model.status),
      planned === null
        ? logForm(h, model, "Log a problem")
        : guidedCard(h, model, h.props.sessionId, planned, circuits, problems, h.props.sheet || h.props.finishing || h.props.circuitSheet),
      planned === null
        ? h.div.class("card stack").children(
            h.div.class("row spread").children(
              h.h2("This session"),
              h.span.class("muted").children(`${problems.length} problems · ${sends} sends`),
            ),
            list,
          )
        : h.div.class("card drawer").children(
            Disclosure(h, {
              key: "drawer",
              open: model.drawerOpen,
              onToggle: (open) => LogSessionMessage.ToggledDrawer({ open }),
              className: "drawer-disclosure",
              heading: true,
              summary: [
                h.span.class("drawer-title").children("This session"),
                h.span.class("muted").children(`${plural(problems.length, "problem")} · ${sends} sent`),
              ],
              panel: [list],
            }),
          ),
      planned !== null &&
        sheet(h, "other", h.props.sheet, LogSessionMessage.RequestedCloseSheet(), "Another problem", "Cancel", (cancel) => logFields(h, model, cancel)),
      planned !== null &&
        sheet(h, "circuit", h.props.circuitSheet, LogSessionMessage.RequestedCloseCircuit(), "Add a circuit", "Cancel", (cancel) => [
          circuitChoices(h, planned, (circuits.at(-1) ?? planned.workout).type),
          h.props.circuitSheet && model.error !== null && h.p.attr("role", "alert").children(model.error),
          h.div.class("row actions").children(cancel),
        ]),
      sheet(h, "finish", h.props.finishing, LogSessionMessage.RequestedCloseFinish(), "Finish session", "Keep climbing", (cancel) => [
        Form(h, {
          key: "finish",
          onEmit: { Submitted: () => LogSessionMessage.ClickedSaveFinish() },
          view: (form) =>
        form.root(h.form.class("stack")).children(
          AppSelect(h, {
            key: "rpe",
            props: { label: "How hard was it? (RPE 1-10)", value: String(model.rpe), items: itemsOf(Array.from({ length: 10 }, (_, i) => i + 1)), variant: "field" },
            onEmit: { Picked: ({ value }) => LogSessionMessage.SelectedRpe({ rpe: Number(value) }) },
          }),
          TextAreaField(h, {
            key: "notes",
            label: "Notes",
            value: model.notes,
            onUpdate: (notes) => LogSessionMessage.UpdatedNotes({ notes }),
          }),
          h.props.finishing && model.error !== null && h.p.attr("role", "alert").children(model.error),
          h.div.class("row actions").children(
            cancel,
            Button(h, { props: { type: "submit" } }).class("primary").children("Save session"),
          ),
        ),
        }),
      ]),
    )
  },
})
