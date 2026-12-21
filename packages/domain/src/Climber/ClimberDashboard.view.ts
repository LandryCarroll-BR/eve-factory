import * as Domain from "@alchemy.run/domain"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { ClimbSession } from "../ClimbSession/ClimbSession.aggregate.ts"
import { ClimbSessionId } from "../ClimbSession/ClimbSession.id.ts"
import { PlannedWorkout } from "../ClimbSession/PlannedWorkout.ts"
import { SessionSummary } from "../ClimbSession/Problem.ts"
import { Grade, hardest } from "../Grade.ts"
import { mayActFor } from "../mayActFor.ts"
import { NotYours } from "../NotYours.rejection.ts"
import { SignedIn } from "../SignedIn.middleware.ts"
import { Cycle, CycleSettings, nextSettingsAfter } from "../Training/Periodization.ts"
import { TrainingPlan } from "../Training/TrainingPlan.aggregate.ts"
import { ClimberId } from "./Climber.id.ts"

/** How many finished sessions the dashboard lists. */
export const RECENT_SESSIONS = 20
/** How many weeks of progress the dashboard keeps (two years). */
export const PROGRESS_WEEKS = 104

const SessionRow = Schema.Struct({
  sessionId: ClimbSessionId,
  /** Epoch milliseconds. */
  finishedAt: Schema.Finite,
  plannedWorkout: Schema.NullOr(PlannedWorkout),
  rpe: Schema.Int,
  summary: SessionSummary,
})

/** One calendar week (Monday to Sunday, UTC) of climbing. */
export const WeekStats = Schema.Struct({
  /** The Monday that starts the week, `YYYY-MM-DD`. */
  weekOf: Schema.String,
  sessions: Schema.Int,
  problems: Schema.Int,
  sends: Schema.Int,
  flashes: Schema.Int,
  hardestSend: Schema.NullOr(Grade),
})
export type WeekStats = typeof WeekStats.Type

const DAY = 24 * 60 * 60 * 1000

/** The Monday of the week holding `at`. 1970-01-01 was a Thursday. */
export const weekOf = (at: DateTime.Utc): string => {
  const days = Math.floor(DateTime.toEpochMillis(at) / DAY)
  const monday = (days - ((days + 3) % 7)) * DAY
  return DateTime.formatIsoDateUtc(DateTime.makeUnsafe(monday))
}

const addToWeek = (
  weeks: ReadonlyArray<WeekStats>,
  week: string,
  summary: SessionSummary,
): ReadonlyArray<WeekStats> => {
  const existing = weeks.find((w) => w.weekOf === week) ?? {
    weekOf: week,
    sessions: 0,
    problems: 0,
    sends: 0,
    flashes: 0,
    hardestSend: null,
  }
  const updated: WeekStats = {
    weekOf: week,
    sessions: existing.sessions + 1,
    problems: existing.problems + summary.problems,
    sends: existing.sends + summary.sends,
    flashes: existing.flashes + summary.flashes,
    hardestSend: hardest(existing.hardestSend, summary.hardestSend),
  }
  return [...weeks.filter((w) => w.weekOf !== week), updated]
    .toSorted((a, b) => (a.weekOf < b.weekOf ? -1 : a.weekOf > b.weekOf ? 1 : 0))
    .slice(-PROGRESS_WEEKS)
}

/** The climber's training plan: the cycle running (or the last one, once stopped) and what the next is generated from. */
export const PlanState = Schema.Struct({
  status: Schema.Literals(["Active", "Stopped"]),
  current: Cycle,
  next: CycleSettings,
})
export type PlanState = typeof PlanState.Type

/** What the dashboard holds for one climber. */
export const DashboardState = Schema.Struct({
  plan: Schema.NullOr(PlanState),
  openSessions: Schema.Array(
    Schema.Struct({
      sessionId: ClimbSessionId,
      startedAt: Schema.Finite,
      plannedWorkout: Schema.NullOr(PlannedWorkout),
    }),
  ),
  recent: Schema.Array(SessionRow),
  /** Backfill recent and recover weekly bests after a deletion. */
  older: Schema.Array(SessionRow),
  weeks: Schema.Array(WeekStats),
})
export type DashboardState = typeof DashboardState.Type

const sessionWeek = (row: typeof SessionRow.Type) => weekOf(DateTime.makeUnsafe(row.finishedAt))

const sessionLists = (rows: ReadonlyArray<typeof SessionRow.Type>, weeks: ReadonlyArray<WeekStats>) => ({
  recent: rows.slice(0, RECENT_SESSIONS),
  older: rows.slice(RECENT_SESSIONS).filter((row) => weeks.length > 0 && sessionWeek(row) >= weeks[0]!.weekOf),
  weeks,
})

/**
 * Everything the app's home screen shows for one climber: the training plan,
 * sessions in progress, recent sessions, and weekly progress. Which week of the
 * plan is current is up to the reader, since a view doesn't know today's date.
 */
export class ClimberDashboard extends Domain.View(
  "ClimberDashboard",
  {
    version: 3,
    from: [ClimbSession, TrainingPlan],
    key: ClimberId,
    middleware: [SignedIn],
    rejects: [NotYours],
    keyOf: {
      ClimbSessionStarted: ({ event }) => event.climberId,
      ClimbSessionFinished: ({ event }) => event.climberId,
      ClimbSessionDeleted: ({ event }) => event.climberId,
      CyclePlanned: ({ event }) => event.climberId,
      NextCycleAdjusted: ({ source }) => source.id,
      CycleRevised: ({ event }) => event.climberId,
      TrainingPlanStopped: ({ source }) => source.id,
    },
    state: DashboardState,
    initial: { plan: null, openSessions: [], recent: [], older: [], weeks: [] },
    evolve: {
      ClimbSessionStarted: (d, e, { source, at }) => ({
        ...d,
        openSessions: [
          ...d.openSessions,
          { sessionId: source.id, startedAt: DateTime.toEpochMillis(at), plannedWorkout: e.plannedWorkout },
        ],
      }),
      ClimbSessionFinished: (d, e, { source, at }) => ({
        ...d,
        openSessions: d.openSessions.filter((s) => s.sessionId !== source.id),
        ...sessionLists([
          {
            sessionId: source.id,
            finishedAt: DateTime.toEpochMillis(at),
            plannedWorkout: e.plannedWorkout,
            rpe: e.rpe,
            summary: e.summary,
          },
          ...d.recent,
          ...d.older,
        ], addToWeek(d.weeks, weekOf(at), e.summary)),
      }),
      ClimbSessionDeleted: (d, _, { source }) => {
        const rows = [...d.recent, ...d.older]
        const removed = rows.find((s) => s.sessionId === source.id)
        if (!removed) return { ...d, openSessions: d.openSessions.filter((s) => s.sessionId !== source.id) }
        const remaining = rows.filter((s) => s.sessionId !== source.id)
        const week = sessionWeek(removed)
        let weeks: ReadonlyArray<WeekStats> = d.weeks.filter((w) => w.weekOf !== week)
        for (const row of remaining) {
          if (sessionWeek(row) === week) weeks = addToWeek(weeks, week, row.summary)
        }
        return { ...d, ...sessionLists(remaining, weeks) }
      },
      CyclePlanned: (d, e) => ({
        ...d,
        plan: { status: "Active" as const, current: e.cycle, next: nextSettingsAfter(e.cycle.settings) },
      }),
      NextCycleAdjusted: (d, e) => ({ ...d, plan: d.plan && { ...d.plan, next: e.settings } }),
      CycleRevised: (d, e) => ({ ...d, plan: d.plan && { ...d.plan, current: e.cycle, next: e.next } }),
      TrainingPlanStopped: (d) => ({ ...d, plan: d.plan && { ...d.plan, status: "Stopped" as const } }),
    },
  },
  {
    description:
      "A climber's home screen: the current training cycle (weeks, phases, planned workouts), sessions in progress, the 20 latest sessions, and weekly progress (sessions, sends, flashes, hardest send).",
  },
) {}

/** Keyed by climber, so the key alone decides who may read it. */
export const ClimberDashboardLive = ClimberDashboard.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* mayActFor(request.key)
    }),
  ),
)
