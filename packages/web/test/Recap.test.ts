import type { DashboardState } from "@climb/domain/Climber/ClimberDashboard.view"
import { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import type { PlannedWorkout } from "@climb/domain/ClimbSession/PlannedWorkout"
import { type Problem, ProblemId, type SessionSummary, summarize } from "@climb/domain/ClimbSession/Problem"
import type { Grade } from "@climb/domain/Grade"
import { dayOf, defaultsFor, generateCycle } from "@climb/domain/Training/Periodization"
import { describe, expect, it } from "vitest"
import { guidedId } from "../src/Guide.ts"
import { duration, gradePyramid, isNewBest, planImpact, styleTally, weekTrend, workoutProgress } from "../src/Recap.ts"

const sessionId = ClimbSessionId.make("s-1")
const other = ClimbSessionId.make("s-0")

let n = 0
const problem = (grade: Grade, outcome: Problem["outcome"], extra: Partial<Problem> = {}): Problem => ({
  problemId: ProblemId.make(`p-${n++}`),
  grade,
  attempts: outcome === "Flash" ? 1 : 2,
  outcome,
  styles: [],
  ...extra,
})

const summary = (hardestSend: Grade | null): SessionSummary => ({ problems: 1, attempts: 1, sends: hardestSend ? 1 : 0, flashes: 0, hardestSend })

const row = (id: ClimbSessionId, hardestSend: Grade | null, finishedAt = Date.parse("2027-01-05T18:00:00Z"), plannedWorkout: PlannedWorkout | null = null) =>
  ({ sessionId: id, finishedAt, plannedWorkout, rpe: 6, summary: summary(hardestSend) })

// A Linear cycle of 3 sessions a week from Monday 2027-01-04: 5 capacity weeks first.
const cycle = generateCycle(1, dayOf("2027-01-04"), defaultsFor("Linear", "V5", 3))
const dashboard = (rows: ReadonlyArray<ReturnType<typeof row>> = [], status: "Active" | "Stopped" = "Active"): DashboardState => ({
  plan: { status, current: cycle, next: cycle.settings },
  openSessions: [],
  recent: rows,
  older: [],
  weeks: [],
})

describe("gradePyramid", () => {
  it("buckets each grade by outcome, hardest first", () => {
    expect(gradePyramid([
      problem("V3", "Flash"), problem("V5", "Project"), problem("V3", "Send"), problem("V5", "Send"), problem("V4", "Flash"),
    ])).toEqual([
      { grade: "V5", flash: 0, send: 1, project: 1 },
      { grade: "V4", flash: 1, send: 0, project: 0 },
      { grade: "V3", flash: 1, send: 1, project: 0 },
    ])
    expect(gradePyramid([])).toEqual([])
  })
})

describe("isNewBest", () => {
  it("needs a send harder than every other session's", () => {
    expect(isNewBest(sessionId, "V6", dashboard([row(other, "V5")]))).toBe(true)
    expect(isNewBest(sessionId, "V5", dashboard([row(other, "V5")]))).toBe(false)
    expect(isNewBest(sessionId, "V4", dashboard([row(other, "V5")]))).toBe(false)
    expect(isNewBest(sessionId, null, dashboard([row(other, "V5")]))).toBe(false)
  })

  it("isn't a best on a first session, and leaves the session itself out", () => {
    expect(isNewBest(sessionId, "V6", dashboard([]))).toBe(false)
    expect(isNewBest(sessionId, "V6", dashboard([row(sessionId, "V6")]))).toBe(false)
    expect(isNewBest(sessionId, "V6", dashboard([row(sessionId, "V6"), row(other, "V4")]))).toBe(true)
  })
})

describe("planImpact", () => {
  const day = dayOf("2027-01-06")

  it("counts a planned session's slot as done before the dashboard catches up, and points at the next open slot", () => {
    const impact = planImpact(dashboard(), { cycle: 1, week: 1, slot: 0 }, day)
    expect(impact).toMatchObject({ kind: "planned", thisSlot: 0, week: { week: 1, phase: "Capacity" } })
    if (impact.kind !== "planned") throw new Error("planned")
    expect([...impact.done]).toEqual([0])
    expect(impact.next).toMatchObject({ kind: "slot", workout: { slot: 1 } })
  })

  it("points at next week once the week is done", () => {
    const rows = [row(other, "V4", undefined, { cycle: 1, week: 5, slot: 0 }), row(ClimbSessionId.make("s-2"), "V4", undefined, { cycle: 1, week: 5, slot: 1 })]
    const impact = planImpact(dashboard(rows), { cycle: 1, week: 5, slot: 2 }, day)
    expect(impact).toMatchObject({ kind: "planned", next: { kind: "week", week: { week: 6, phase: "Strength" } } })
  })

  it("points at the next cycle after its last week", () => {
    const last = cycle.weeks.length
    const rows = [row(other, "V4", undefined, { cycle: 1, week: last, slot: 0 }), row(ClimbSessionId.make("s-2"), "V4", undefined, { cycle: 1, week: last, slot: 1 })]
    expect(planImpact(dashboard(rows), { cycle: 1, week: last, slot: 2 }, day)).toMatchObject({
      kind: "planned",
      next: { kind: "cycle", number: 2, startsOn: cycle.endsOn },
    })
  })

  it("places an unplanned session in the week it finished, without filling a slot", () => {
    const impact = planImpact(dashboard([row(other, "V4", undefined, { cycle: 1, week: 2, slot: 0 })]), null, dayOf("2027-01-12"))
    expect(impact).toMatchObject({ kind: "unplanned", thisSlot: null, week: { week: 2 }, next: { kind: "slot", workout: { slot: 1 } } })
    if (impact.kind !== "unplanned") throw new Error("unplanned")
    expect([...impact.done]).toEqual([0])
  })

  it("names an earlier cycle's week, and says nothing without a running plan", () => {
    expect(planImpact(dashboard(), { cycle: 0, week: 3, slot: 1 }, day)).toEqual({ kind: "past", cycle: 0, week: 3 })
    expect(planImpact(dashboard([], "Stopped"), { cycle: 1, week: 1, slot: 0 }, day)).toEqual({ kind: "past", cycle: 1, week: 1 })
    expect(planImpact(dashboard([], "Stopped"), null, day)).toEqual({ kind: "none" })
    expect(planImpact({ ...dashboard(), plan: null }, null, day)).toEqual({ kind: "none" })
    expect(planImpact(dashboard(), null, dayOf("2026-12-01"))).toEqual({ kind: "none" })
  })
})

describe("weekTrend", () => {
  const finishedAt = Date.parse("2027-01-13T18:00:00Z")
  const mine = summarize([problem("V5", "Send"), problem("V3", "Flash")])
  const weeks = [
    { weekOf: "2027-01-04", sessions: 2, problems: 6, sends: 5, flashes: 2, hardestSend: "V4" as const },
    { weekOf: "2027-01-11", sessions: 1, problems: 3, sends: 2, flashes: 1, hardestSend: "V3" as const },
  ]

  it("adds a session the dashboard hasn't counted to its week", () => {
    const trend = weekTrend({ ...dashboard(), weeks }, { sessionId, finishedAt, summary: mine })
    expect(trend.thisWeek).toEqual({ weekOf: "2027-01-11", sessions: 2, problems: 5, sends: 4, flashes: 2, hardestSend: "V5" })
    expect(trend.lastWeek).toEqual(weeks[0])
    expect(trend.weeks.map((w) => w.weekOf)).toEqual([
      "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11",
    ])
    expect(trend.weeks[0]!.sends).toBe(0)
  })

  it("doesn't count a session twice once the dashboard has it", () => {
    const trend = weekTrend({ ...dashboard([row(sessionId, "V5", finishedAt)]), weeks }, { sessionId, finishedAt, summary: mine })
    expect(trend.thisWeek).toEqual(weeks[1])
  })
})

describe("duration", () => {
  it("reads in minutes, then hours", () => {
    const at = Date.parse("2027-01-05T18:00:00Z")
    expect(duration(at, at + 20_000)).toBe("under a minute")
    expect(duration(at, at + 42 * 60_000)).toBe("42 min")
    expect(duration(at, at + 72 * 60_000)).toBe("1 h 12 min")
    expect(duration(at, at + 120 * 60_000)).toBe("2 h")
  })
})

describe("workoutProgress", () => {
  const guided = (i: number, attempts: number, outcome: Problem["outcome"] = "Send") =>
    problem("V4", outcome, { problemId: guidedId(sessionId, 0, i), attempts })

  it("reads each guide's shape", () => {
    expect(workoutProgress("FourByFours", sessionId, [0, 1, 2, 3].map((i) => guided(i, 4)))).toBe("4 of 4 rounds")
    expect(workoutProgress("FourByFours", sessionId, [guided(0, 2)])).toBe("0 of 4 rounds")
    expect(workoutProgress("VolumeCircuit", sessionId, [guided(0, 2), guided(1, 2)])).toBe("2 of 15 problems")
    expect(workoutProgress("LimitBouldering", sessionId, [guided(0, 5, "Project")])).toBe("5 attempts on 1 problem")
  })
})

describe("styleTally", () => {
  it("counts styles, most frequent first", () => {
    expect(styleTally([
      problem("V3", "Flash", { styles: ["Crimp", "Slab"] }), problem("V4", "Send", { styles: ["Crimp"] }),
    ])).toEqual([["Crimp", 2], ["Slab", 1]])
  })
})
