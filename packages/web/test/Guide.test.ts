import { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import { attemptsProblem, type Problem, ProblemId } from "@climb/domain/ClimbSession/Problem"
import { describe, expect, it } from "vitest"
import { bandGrades, clock, GUIDES, guidedId, guidedProblems, lap, nextIndex, roundsProgress, spread } from "../src/Guide.ts"

const sessionId = ClimbSessionId.make("s-1")
const id = (i: number) => guidedId(sessionId, 0, i)

describe("lap", () => {
  it("adds up attempts, keeps a send, and stays valid", () => {
    const flash = lap(undefined, id(0), "V3", true)
    expect(flash).toMatchObject({ attempts: 1, outcome: "Flash", grade: "V3" })
    // A sent problem stays sent on a later fall, and is no longer a flash.
    expect(lap(flash, id(0), "V9", false)).toMatchObject({ attempts: 2, outcome: "Send", grade: "V3" })
    const fell = lap(undefined, id(1), "V4", false)
    expect(fell).toMatchObject({ attempts: 1, outcome: "Project" })
    expect(lap(fell, id(1), "V4", false)).toMatchObject({ attempts: 2, outcome: "Project" })
    expect(lap(lap(fell, id(1), "V4", false), id(1), "V4", true)).toMatchObject({ attempts: 3, outcome: "Send" })
  })

  it("never breaks the attempts rule", () => {
    let problem: Problem | undefined
    for (const sent of [false, true, false, true, false]) {
      problem = lap(problem, id(0), "V5", sent)
      expect(attemptsProblem(problem.outcome, problem.attempts)).toBeNull()
    }
  })
})

describe("roundsProgress", () => {
  const guide = { problems: 4, rounds: 4 }
  const lapped = (...laps: Array<number>): Array<Problem> =>
    laps.flatMap((n, i) => (n === 0 ? [] : [{ problemId: id(i), grade: "V3", attempts: n, outcome: "Send", styles: [] }]))

  it("starts on the first problem of round one", () => {
    expect(roundsProgress(guide, sessionId, 0, [])).toEqual({ done: 0, next: 0, laps: [0, 0, 0, 0] })
  })

  it("moves through a round, then into the next", () => {
    expect(roundsProgress(guide, sessionId, 0, lapped(1, 1))).toMatchObject({ done: 0, next: 2 })
    expect(roundsProgress(guide, sessionId, 0, lapped(1, 1, 1, 1))).toMatchObject({ done: 1, next: 0 })
    expect(roundsProgress(guide, sessionId, 0, lapped(2, 1, 1, 1))).toMatchObject({ done: 1, next: 1 })
  })

  it("is done after every round", () => {
    expect(roundsProgress(guide, sessionId, 0, lapped(4, 4, 4, 4))).toMatchObject({ done: 4, next: null })
  })
})

describe("guided problems", () => {
  const generic: Problem = { problemId: ProblemId.make("seed:0"), grade: "V2", attempts: 1, outcome: "Flash", styles: [] }
  const at = (i: number): Problem => ({ problemId: id(i), grade: "V2", attempts: 1, outcome: "Flash", styles: [] })

  it("leaves out problems logged with the generic form, and orders by index", () => {
    expect(guidedProblems(sessionId, 0, [at(10), generic, at(2)]).map((p) => p.problemId)).toEqual([id(2), id(10)])
    expect(nextIndex(sessionId, 0, [generic])).toBe(0)
    expect(nextIndex(sessionId, 0, [at(10), generic, at(2)])).toBe(11)
  })
})

describe("circuits", () => {
  const inCircuit = (circuit: number, i: number): Problem =>
    lap(undefined, guidedId(sessionId, circuit, i), "V3", true, circuit)

  it("keeps the planned workout's ids, and gives each added circuit its own", () => {
    expect(guidedId(sessionId, 0, 2)).toBe("s-1:g:2")
    expect(guidedId(sessionId, 1, 2)).toBe("s-1:c1:g:2")
    expect(inCircuit(0, 0)).not.toHaveProperty("circuit")
    expect(inCircuit(2, 0)).toMatchObject({ circuit: 2 })
  })

  it("reads each circuit's progress apart from the others", () => {
    const problems = [inCircuit(0, 0), inCircuit(0, 1), inCircuit(1, 0), inCircuit(2, 4)]
    expect(guidedProblems(sessionId, 0, problems)).toHaveLength(2)
    expect(guidedProblems(sessionId, 1, problems)).toHaveLength(1)
    expect(nextIndex(sessionId, 1, problems)).toBe(1)
    expect(nextIndex(sessionId, 2, problems)).toBe(5)
    expect(nextIndex(sessionId, 3, problems)).toBe(0)
    expect(roundsProgress({ problems: 4, rounds: 4 }, sessionId, 1, problems)).toMatchObject({ done: 0, next: 1, laps: [1, 0, 0, 0] })
  })

  it("leaves out a problem whose id and circuit disagree", () => {
    const stray = { ...inCircuit(1, 0), circuit: 2 }
    expect(guidedProblems(sessionId, 1, [stray])).toEqual([])
    expect(guidedProblems(sessionId, 2, [stray])).toEqual([])
  })
})

describe("grades", () => {
  it("lists a band and spreads picks across it", () => {
    expect(bandGrades("V3", "V5")).toEqual(["V3", "V4", "V5"])
    expect(spread("V3", "V4", 4)).toEqual(["V3", "V3", "V4", "V4"])
    expect(spread("V2", "V2", 4)).toEqual(["V2", "V2", "V2", "V2"])
  })
})

it("formats a rest", () => {
  expect(clock(210)).toBe("3:30")
  expect(clock(59)).toBe("0:59")
})

it("guides every workout type", () => {
  expect(Object.keys(GUIDES).sort()).toEqual(
    ["EasyVolume", "FourByFours", "LimitBouldering", "PowerBouldering", "Projecting", "VolumeCircuit"],
  )
})
