import { DashboardState, weekOf, type WeekStats } from "@climb/domain/Climber/ClimberDashboard.view"
import { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import type { Circuit } from "@climb/domain/ClimbSession/Circuit"
import type { PlannedWorkout } from "@climb/domain/ClimbSession/PlannedWorkout"
import { type Problem, type SessionSummary, type Style, summarize } from "@climb/domain/ClimbSession/Problem"
import type { Video } from "@climb/domain/ClimbSession/Video"
import { type Grade, gradeIndex, hardest } from "@climb/domain/Grade"
import {
  type Cycle,
  type Day,
  dayOf,
  isoOf,
  type Phase,
  type Week,
  weekOn,
  type Workout,
  type WorkoutType,
} from "@climb/domain/Training/Periodization"
import * as DateTime from "effect/DateTime"
import * as Option from "effect/Option"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Meter } from "effect/ui/kit"
import { Clips } from "./Clips.ts"
import { ClimbingUI } from "./Climbing.ts"
import { localToday, phaseBadge, phaseClass, shortDate, shortDay, workoutTitle } from "./format.ts"
import { GUIDES, guidedProblems, roundsProgress } from "./Guide.ts"
import { timeline } from "./Timeline.ts"

type Dashboard = DashboardState
type Sessions = Pick<Dashboard, "recent" | "older">

// CALCULATIONS

/** This week's planned slots: which are done, and which have a session open. */
export const slotsOf = (dashboard: Pick<Dashboard, "recent" | "older" | "openSessions">, cycle: Cycle, week: Week) => {
  const inWeek = (p: PlannedWorkout | null): p is PlannedWorkout =>
    p !== null && p.cycle === cycle.number && p.week === week.week
  const done = new Set(
    [...dashboard.recent, ...dashboard.older].map((s) => s.plannedWorkout).filter(inWeek).map((p) => p.slot),
  )
  const open = new Map<number, ClimbSessionId>()
  for (const s of dashboard.openSessions) {
    if (inWeek(s.plannedWorkout)) open.set(s.plannedWorkout.slot, s.sessionId)
  }
  return { done, open }
}

/** How a session's problems spread over grades: one row per grade tried, hardest first. */
export interface GradeRow {
  readonly grade: Grade
  readonly flash: number
  readonly send: number
  readonly project: number
}

export const gradePyramid = (problems: ReadonlyArray<Problem>): ReadonlyArray<GradeRow> => {
  const rows = new Map<Grade, { flash: number; send: number; project: number }>()
  for (const p of problems) {
    const row = rows.get(p.grade) ?? { flash: 0, send: 0, project: 0 }
    if (p.outcome === "Flash") row.flash += 1
    else if (p.outcome === "Send") row.send += 1
    else row.project += 1
    rows.set(p.grade, row)
  }
  return [...rows].map(([grade, row]) => ({ grade, ...row })).toSorted((a, b) => gradeIndex(b.grade) - gradeIndex(a.grade))
}

/**
 * Whether `hardestSend` beats every other session the dashboard holds (about
 * two years). A first session, or a tie, isn't a new best.
 */
export const isNewBest = (sessionId: ClimbSessionId, hardestSend: Grade | null, sessions: Sessions): boolean => {
  if (hardestSend === null) return false
  let best: Grade | null = null
  for (const row of [...sessions.recent, ...sessions.older]) {
    if (row.sessionId !== sessionId) best = hardest(best, row.summary.hardestSend)
  }
  return best !== null && gradeIndex(hardestSend) > gradeIndex(best)
}

/** What comes after a session in the plan: an open slot this week, next week, or the next cycle. */
export type NextUp =
  | { readonly kind: "slot"; readonly workout: Workout }
  | { readonly kind: "week"; readonly week: Week }
  | { readonly kind: "cycle"; readonly number: number; readonly startsOn: Day }

/** Where a session leaves the climber's plan. */
export type PlanImpact =
  | { readonly kind: "none" }
  | { readonly kind: "past"; readonly cycle: number; readonly week: number }
  | {
      readonly kind: "planned" | "unplanned"
      readonly cycle: Cycle
      readonly week: Week
      readonly done: ReadonlySet<number>
      /** The slot this session filled. `null` when it was unplanned. */
      readonly thisSlot: number | null
      readonly next: NextUp
    }

const nextUp = (cycle: Cycle, week: Week, done: ReadonlySet<number>): NextUp => {
  const open = week.workouts.find((w) => !done.has(w.slot))
  if (open !== undefined) return { kind: "slot", workout: open }
  const following = cycle.weeks.find((w) => w.week === week.week + 1)
  return following !== undefined
    ? { kind: "week", week: following }
    : { kind: "cycle", number: cycle.number + 1, startsOn: cycle.endsOn }
}

/**
 * A session's place in the running cycle. A planned session sits in its own
 * week, and its slot counts as done even before the dashboard has caught up.
 * An unplanned one sits in the week holding `day`, the day it finished.
 */
export const planImpact = (
  dashboard: Pick<Dashboard, "plan" | "recent" | "older" | "openSessions">,
  planned: PlannedWorkout | null,
  day: Day,
): PlanImpact => {
  const plan = dashboard.plan
  const past = planned === null ? { kind: "none" as const } : { kind: "past" as const, cycle: planned.cycle, week: planned.week }
  if (plan === null || plan.status !== "Active") return past
  const cycle = plan.current
  if (planned !== null && planned.cycle !== cycle.number) return past
  const week = planned === null ? weekOn(cycle, day) : cycle.weeks.find((w) => w.week === planned.week)
  if (week === undefined) return past
  const done = new Set(slotsOf(dashboard, cycle, week).done)
  if (planned !== null) done.add(planned.slot)
  return {
    kind: planned === null ? "unplanned" : "planned",
    cycle,
    week,
    done,
    thisSlot: planned?.slot ?? null,
    next: nextUp(cycle, week, done),
  }
}

const emptyWeek = (weekOf: string): WeekStats => ({ weekOf, sessions: 0, problems: 0, sends: 0, flashes: 0, hardestSend: null })

const withSession = (week: WeekStats, summary: SessionSummary): WeekStats => ({
  weekOf: week.weekOf,
  sessions: week.sessions + 1,
  problems: week.problems + summary.problems,
  sends: week.sends + summary.sends,
  flashes: week.flashes + summary.flashes,
  hardestSend: hardest(week.hardestSend, summary.hardestSend),
})

/** How many weeks the recap's trend strip shows. */
export const TREND_WEEKS = 8

/**
 * The week a session finished in, the week before, and the last
 * `TREND_WEEKS` weeks, oldest first. A session the dashboard hasn't counted
 * yet is added to its week.
 */
export const weekTrend = (
  dashboard: Pick<Dashboard, "weeks" | "recent" | "older">,
  session: { readonly sessionId: ClimbSessionId; readonly finishedAt: number; readonly summary: SessionSummary },
): { readonly thisWeek: WeekStats; readonly lastWeek: WeekStats; readonly weeks: ReadonlyArray<WeekStats> } => {
  const week = weekOf(DateTime.makeUnsafe(session.finishedAt))
  const byWeek = new Map(dashboard.weeks.map((w) => [w.weekOf, w]))
  const counted = [...dashboard.recent, ...dashboard.older].some((r) => r.sessionId === session.sessionId)
  if (!counted) byWeek.set(week, withSession(byWeek.get(week) ?? emptyWeek(week), session.summary))
  const monday = dayOf(week)
  const weeks = Array.from({ length: TREND_WEEKS }, (_, i) => {
    const iso = isoOf(monday - 7 * (TREND_WEEKS - 1 - i))
    return byWeek.get(iso) ?? emptyWeek(iso)
  })
  return { thisWeek: weeks[TREND_WEEKS - 1]!, lastWeek: weeks[TREND_WEEKS - 2]!, weeks }
}

/** How long a session took, such as "42 min" or "1 h 12 min". */
export const duration = (startedAt: number, finishedAt: number): string => {
  const minutes = Math.round(Math.max(0, finishedAt - startedAt) / 60_000)
  if (minutes < 1) return "under a minute"
  if (minutes < 60) return `${minutes} min`
  const rest = minutes % 60
  return rest === 0 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 60)} h ${rest} min`
}

/** How far the planned workout got, by its guide: rounds, a problem count, or attempts. */
export const workoutProgress = (type: WorkoutType, sessionId: ClimbSessionId, problems: ReadonlyArray<Problem>): string => {
  const guide = GUIDES[type]
  const guided = guidedProblems(sessionId, 0, problems)
  switch (guide.shape) {
    case "Rounds":
      return `${roundsProgress(guide, sessionId, 0, problems).done} of ${guide.rounds} rounds`
    case "Count":
      return `${guided.length} of ${guide.target} problems`
    case "Attempts": {
      const attempts = guided.reduce((n, p) => n + p.attempts, 0)
      return `${plural(attempts, "attempt")} on ${plural(guided.length, "problem")}`
    }
  }
}

/** The styles climbed, most frequent first. */
export const styleTally = (problems: ReadonlyArray<Problem>): ReadonlyArray<readonly [Style, number]> => {
  const counts = new Map<Style, number>()
  for (const p of problems) for (const style of p.styles) counts.set(style, (counts.get(style) ?? 0) + 1)
  return [...counts].toSorted((a, b) => b[1] - a[1])
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
const band = (low: Grade, high: Grade) => (low === high ? low : `${low}–${high}`)

// COMPONENT

export const RecapMessage = UiSchema.TaggedEnum({ ClickedDone: {}, ClickedResume: {} })
type RecapMessage = typeof RecapMessage.Type

export const RecapEvents = UiSchema.TaggedEnum({ Done: {}, Resume: { sessionId: ClimbSessionId } })

type H = Html.H<RecapMessage>

interface Finished {
  readonly plannedWorkout: PlannedWorkout | null
  readonly startedAt: number
  readonly finishedAt: number
  readonly problems: ReadonlyArray<Problem>
  readonly circuits: ReadonlyArray<Circuit>
  readonly rpe: number
  readonly notes: string | null
  readonly videos: ReadonlyArray<Video>
}

const PHASE_NEXT: Record<Phase, string> = {
  Capacity: "builds capacity",
  Strength: "builds strength",
  Power: "builds power",
  Deload: "is a deload",
}

const nextLine = (impact: Extract<PlanImpact, { readonly cycle: Cycle }>): string => {
  const next = impact.next
  switch (next.kind) {
    case "slot":
      return `Next: ${workoutTitle(next.workout.type)}, ${band(next.workout.low, next.workout.high)}`
    case "week":
      return next.week.phase !== impact.week.phase && next.week.phase !== "Deload"
        ? `Week done. Next week starts ${next.week.phase.toLowerCase()}.`
        : `Week done. Next week ${PHASE_NEXT[next.week.phase]}.`
    case "cycle":
      return `Cycle done. The next cycle starts ${shortDay(next.startsOn)}.`
  }
}

const tile = (h: H, value: string, label: string) => h.div.children(h.strong(value), h.span.class("muted").children(label))

/** A tile that compares this week with the last: higher, lower or the same. */
const trendTile = (h: H, value: string, label: string, now: number, before: number, change: string) =>
  h.div.children(
    h.strong(value),
    h.span.class("muted").children(label),
    now === before
      ? h.span.class("delta same").children("same as last week")
      : h.span.class("delta", now > before ? "up" : "down").children(`${now > before ? "▲" : "▼"} ${change}`),
  )

const hero = (h: H, session: Finished, impact: PlanImpact, best: Grade | null) => {
  const inCycle = impact.kind === "planned" ? impact : null
  const workout = inCycle?.week.workouts.find((w) => w.slot === inCycle.thisSlot)
  const phase = inCycle?.week.phase
  const title = workout !== undefined
    ? workoutTitle(workout.type)
    : impact.kind === "past"
      ? `A past cycle, week ${impact.week}`
      : "Unplanned session"
  const date = shortDate(localToday(new Date(session.finishedAt)))
  return h.section.class("card recap-hero", phase !== undefined && phaseClass(phase)).attr("aria-label", "Session summary").children(
    h.div.class("banner stack").children(
      h.p.class("kicker").children("Session complete"),
      h.h2(title),
      h.div.class("row").children(
        phase !== undefined && phaseBadge(h, phase),
        h.span.class("muted").children(`${date} · ${duration(session.startedAt, session.finishedAt)} · RPE ${session.rpe}`),
      ),
      best !== null && h.p.class("best-ribbon").children(`New hardest send · ${best}`),
    ),
  )
}

const statTiles = (h: H, summary: SessionSummary) =>
  h.section.class("card stats recap-stats").attr("aria-label", "Totals").children(
    tile(h, `${summary.sends}/${summary.problems}`, "sent"),
    tile(h, String(summary.flashes), "flashes"),
    tile(h, summary.hardestSend ?? "—", "hardest"),
    tile(h, String(summary.attempts), "attempts"),
    tile(h, summary.problems === 0 ? "—" : `${Math.round((summary.sends / summary.problems) * 100)}%`, "send rate"),
  )

const pyramid = (h: H, problems: ReadonlyArray<Problem>, target: Workout | undefined) => {
  const rows = gradePyramid(problems)
  if (rows.length === 0) return h.div.class("card").children(h.p.class("muted").children("No problems logged."))
  const max = Math.max(...rows.map((r) => r.flash + r.send + r.project))
  const inBand = (grade: Grade) =>
    target !== undefined && gradeIndex(grade) >= gradeIndex(target.low) && gradeIndex(grade) <= gradeIndex(target.high)
  const seg = (kind: "flash" | "send" | "project", n: number) =>
    n > 0 && h.span.class("seg", kind).style({ width: `${(n / max) * 100}%` })
  return h.section.class("card stack").attr("aria-label", "Grades").children(
    h.div.class("row spread").children(
      h.h2("Grades"),
      h.div.class("legend row").attr("aria-hidden", "true").children(
        h.span.class("key flash").children("Flash"),
        h.span.class("key send").children("Send"),
        h.span.class("key project").children("Not sent"),
      ),
    ),
    h.ul.class("pyramid").children(
      ...rows.map((r) =>
        h.li
          .key(r.grade)
          .class("pyramid-row", inBand(r.grade) && "in-band")
          .attr("aria-label", `${r.grade}: ${r.flash} flashed, ${r.send} sent, ${r.project} not sent`)
          .children(
            h.span.class("grade").children(r.grade),
            h.div.class("pyramid-bar").children(seg("flash", r.flash), seg("send", r.send), seg("project", r.project)),
            h.span.class("muted count").children(String(r.flash + r.send + r.project)),
          ),
      ),
    ),
    target !== undefined && h.p.class("muted target-note").children(`Shaded rows are the target, ${band(target.low, target.high)}.`),
  )
}

const workoutCard = (h: H, sessionId: ClimbSessionId, session: Finished, workout: Workout) =>
  h.section.class("card stack").attr("aria-label", "Workout").children(
    h.div.class("row spread").children(
      h.h2(workoutTitle(workout.type)),
      h.span.class("muted").children(band(workout.low, workout.high)),
    ),
    h.p.children(workoutProgress(workout.type, sessionId, session.problems)),
    session.circuits.length > 0 &&
      h.ul.class("list").attr("aria-label", "Added circuits").children(
        ...session.circuits.map((c, i) => {
          const inCircuit = session.problems.filter((p) => p.circuit === i + 1)
          const sent = inCircuit.filter((p) => p.outcome !== "Project").length
          return h.li.key(String(i)).children(
            h.span(`+ ${workoutTitle(c.type)}`),
            h.span.class("muted").children(`${band(c.low, c.high)} · ${sent} of ${plural(inCircuit.length, "problem")} sent`),
          )
        }),
      ),
  )

const planCard = (h: H, impact: PlanImpact) => {
  if (impact.kind === "none") return null
  if (impact.kind === "past") {
    return h.section.class("card stack").attr("aria-label", "Your plan").children(
      h.h2("Your plan"),
      h.p.class("muted").children(`Week ${impact.week} of an earlier cycle. That cycle is over.`),
    )
  }
  const { cycle, week, done, thisSlot } = impact
  const total = week.workouts.length
  const doneCount = week.workouts.filter((w) => done.has(w.slot)).length
  return h.section.class("card plan-card", phaseClass(week.phase)).attr("aria-label", "Your plan").children(
    // The week at a glance: where it is in the cycle, and how full it is.
    h.div.class("plan-head").children(
      h.div.class("row spread").children(
        h.div.children(
          h.span.class("eyebrow").children(cycle.settings._tag),
          h.h2(`Week ${week.week} of ${cycle.weeks.length}`),
        ),
        phaseBadge(h, week.phase),
      ),
      Meter(h, {
        props: { value: doneCount, max: Math.max(1, total) },
        view: (meter) =>
          meter.root(h.div.class("week-meter-block")).children(
            meter.track(h.div.class("week-meter")).children(meter.indicator(h.div.class("week-meter-fill"))),
            meter.label(h.span.class("week-count muted")).children(`${doneCount} of ${total} sessions this week`),
          ),
      }),
    ),
    h.ul.class("slots").children(
      ...week.workouts.map((w) => {
        const isThis = w.slot === thisSlot
        const isDone = done.has(w.slot)
        return h.li.key(String(w.slot)).class("slot", isDone && "done", isThis && "this").attr("aria-label", `Session ${w.slot + 1}`).children(
          h.span.class("slot-mark").attr("aria-hidden", "true"),
          h.div.class("slot-body").children(
            h.strong(workoutTitle(w.type)),
            h.span.class("muted").children(band(w.low, w.high)),
          ),
          h.span.class("slot-status").children(isThis ? "This session" : isDone ? "Done" : "To do"),
        )
      }),
    ),
    thisSlot === null && h.p.class("muted").children("Unplanned, so it doesn't fill a planned slot."),
    h.div.class("next-up").children(
      h.span.class("eyebrow").children("Up next"),
      h.p.children(nextLine(impact)),
    ),
    timeline(h, cycle.weeks.map((w) => w.phase), week.week - 1, "Cycle weeks"),
  )
}

const trendCard = (h: H, trend: ReturnType<typeof weekTrend>) => {
  const { thisWeek, lastWeek, weeks } = trend
  const g = (grade: Grade | null) => (grade === null ? -1 : gradeIndex(grade))
  const top = Math.max(1, ...weeks.map((w) => w.sends))
  return h.section.class("card stack trend").attr("aria-label", "This week").children(
    h.h2("This week"),
    h.div.class("stats").children(
      trendTile(h, String(thisWeek.sessions), "sessions", thisWeek.sessions, lastWeek.sessions, `${Math.abs(thisWeek.sessions - lastWeek.sessions)}`),
      trendTile(h, String(thisWeek.sends), "sends", thisWeek.sends, lastWeek.sends, `${Math.abs(thisWeek.sends - lastWeek.sends)}`),
      trendTile(h, thisWeek.hardestSend ?? "—", "hardest", g(thisWeek.hardestSend), g(lastWeek.hardestSend), `from ${lastWeek.hardestSend ?? "—"}`),
    ),
    h.div.class("bars mini").attr("role", "img").attr("aria-label", `Sends in the last ${TREND_WEEKS} weeks`).children(
      ...weeks.map((w, i) =>
        h.div
          .key(w.weekOf)
          .class("bar", i === weeks.length - 1 && "now")
          .attr("title", `Week of ${shortDate(w.weekOf)}: ${w.sends} sends`)
          .style({ height: `${Math.round((w.sends / top) * 100)}%` }),
      ),
    ),
    h.p.class("muted").style({ fontSize: "0.75rem" }).children(`Sends per week, last ${TREND_WEEKS} weeks`),
  )
}

const notesCard = (h: H, session: Finished) => {
  const styles = styleTally(session.problems)
  if (session.notes === null && styles.length === 0) return null
  return h.section.class("card stack").attr("aria-label", "Notes").children(
    session.notes !== null && h.p.class("notes").children(session.notes),
    styles.length > 0 &&
      h.div.class("row tally").children(
        ...styles.map(([style, n]) => h.span.key(style).class("tag keep").children(`${style} ×${n}`)),
      ),
  )
}

const OUTCOME_WORDS = { Flash: "flash", Send: "sent", Project: "project" } as const

/**
 * The finished session's media, like a run's photos: a strip of the session's
 * own clips that ends in an "Add video" tile. Below it, each problem in the
 * order logged, with a ⋯ menu that adds a clip of it.
 */
const mediaCard = (h: H, sessionId: ClimbSessionId, session: Finished) => {
  const of = (problemId: string | null) => session.videos.filter((v) => (v.problemId ?? null) === problemId)
  return h.section.class("card stack").attr("aria-label", "Media").children(
    h.h2("Media"),
    Clips(h, { key: "clips:session", props: { sessionId, problemId: null, videos: of(null), label: "this session" } }),
    session.problems.length > 0 &&
      h.ul.class("list").attr("aria-label", "Problems").children(
        ...session.problems.map((p, i) =>
          h.li.key(p.problemId).class("problem").children(
            h.div.class("row").children(
              h.span.class("muted").children(`${i + 1}.`),
              h.span.class("grade").children(p.grade),
              h.span.class(`outcome-${p.outcome.toLowerCase()}`).children(OUTCOME_WORDS[p.outcome]),
            ),
            Clips(h, {
              key: `clips:${p.problemId}`,
              props: { sessionId, problemId: p.problemId, videos: of(p.problemId), label: `${p.grade} ${OUTCOME_WORDS[p.outcome]}` },
              onEmit: { RequestedRemoveProblem: () => undefined },
            }),
          ),
        ),
      ),
  )
}

/**
 * The end of a session, like the end of a run: what it was, the totals, the
 * grades by outcome, the planned workout, where it leaves the plan, and the
 * week so far against the last.
 */
export const Recap = Html.component({
  name: "Recap",
  props: Schema.Struct({ sessionId: ClimbSessionId, dashboard: Schema.NullOr(DashboardState) }),
  model: Schema.Struct({}),
  message: RecapMessage,
  events: RecapEvents,
  queries: {
    detail: { query: ClimbingUI.ClimbSessionDetail, args: ({ props }) => ({ key: props.sessionId }) },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedDone: ($) => $.emit(RecapEvents.Done()),
    ClickedResume: ($) => $.emit(RecapEvents.Resume({ sessionId: $.props.sessionId })),
  },
  view: (h) => {
    const notFound = () =>
      h.div.class("card empty stack").children(
        h.h2("Session not found"),
        h.p.class("muted").children("It may have been deleted."),
        Button(h, { onPress: RecapMessage.ClickedDone() }).children("Back to Today"),
      )
    return AsyncResult.match(h.queries.detail, {
      onInitial: () => h.div.class("card skeleton").attr("aria-busy", "true").children(h.p.class("muted").children("Loading session…")),
      onFailure: notFound,
      onSuccess: ({ value }) => {
        const detail = Option.getOrNull(value.state)
        if (detail === null || detail.status === "NotStarted" || detail.status === "Deleted") return notFound()
        if (detail.status === "Active" || detail.finishedAt === null || detail.startedAt === null || detail.rpe === null) {
          return h.div.class("card empty stack").children(
            h.h2("Still in progress"),
            h.p.class("muted").children("Finish the session to see its recap."),
            Button(h, { onPress: RecapMessage.ClickedResume() }).class("primary").children("Resume"),
          )
        }
        const session: Finished = { ...detail, startedAt: detail.startedAt, finishedAt: detail.finishedAt, rpe: detail.rpe }
        const sessionId = h.props.sessionId
        const summary = summarize(session.problems)
        const dashboard = h.props.dashboard
        const impact = dashboard === null
          ? { kind: "none" as const }
          : planImpact(dashboard, session.plannedWorkout, dayOf(localToday(new Date(session.finishedAt))))
        const workout = impact.kind === "planned" ? impact.week.workouts.find((w) => w.slot === impact.thisSlot) : undefined
        const best = dashboard !== null && isNewBest(sessionId, summary.hardestSend, dashboard) ? summary.hardestSend : null
        return h.div.class("stack recap").children(
          hero(h, session, impact, best),
          statTiles(h, summary),
          mediaCard(h, sessionId, session),
          pyramid(h, session.problems, workout),
          workout !== undefined && workoutCard(h, sessionId, session, workout),
          planCard(h, impact),
          dashboard !== null && trendCard(h, weekTrend(dashboard, { sessionId, finishedAt: session.finishedAt, summary })),
          notesCard(h, session),
          Button(h, { onPress: RecapMessage.ClickedDone() }).class("primary wide").children("Done"),
        )
      },
    })
  },
})
