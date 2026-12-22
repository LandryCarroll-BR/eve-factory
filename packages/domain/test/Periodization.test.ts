import { describe, expect, it } from "@effect/vitest"
import * as Schema from "effect/Schema"
import {
  circuitBand,
  Cycle,
  CycleSettings,
  cycleLength,
  DEFAULT_WEEKS,
  defaultsFor,
  focusSessions,
  nextSettingsAfter,
  pastBlockWeeksChanged,
  dayOf,
  generateCycle,
  IsoDate,
  isoOf,
  pastWeeksChanged,
  phasesOf,
  revisedWeeks,
  totalWeeks,
  weekIndexOn,
  weekOn,
} from "../src/Training/Periodization.ts"

const settings = { _tag: "Linear", baselineGrade: "V5", sessionsPerWeek: 3, weeks: DEFAULT_WEEKS } as const

describe("Periodization", () => {
  it("bands an added circuit as its phase would plan it, or by the workout's usual band", () => {
    // Strength plans volume circuits a step harder than capacity does.
    expect(circuitBand("VolumeCircuit", "Strength", "V6")).toEqual({ low: "V3", high: "V4" })
    expect(circuitBand("VolumeCircuit", "Capacity", "V6")).toEqual({ low: "V2", high: "V4" })
    // Deload doesn't plan 4x4s: they take their usual band.
    expect(circuitBand("FourByFours", "Deload", "V6")).toEqual({ low: "V3", high: "V4" })
    expect(circuitBand("Projecting", "Power", "V6")).toEqual({ low: "V6", high: "V7" })
  })

  it("defaults to a 14-week cycle: capacity, strength, power, then deload", () => {
    expect(totalWeeks(DEFAULT_WEEKS)).toBe(14)
    const phases = phasesOf(DEFAULT_WEEKS)
    expect(phases.slice(0, 5)).toEqual(Array(5).fill("Capacity"))
    expect(phases.slice(5, 9)).toEqual(Array(4).fill("Strength"))
    expect(phases.slice(9, 13)).toEqual(Array(4).fill("Power"))
    expect(phases[13]).toBe("Deload")
  })

  it("dates each week and ends the cycle the day after its last week", () => {
    const cycle = generateCycle(1, dayOf("2027-01-04"), settings)
    expect(cycle.weeks).toHaveLength(14)
    expect(isoOf(cycle.weeks[0]!.startsOn)).toBe("2027-01-04")
    expect(isoOf(cycle.weeks[1]!.startsOn)).toBe("2027-01-11")
    expect(isoOf(cycle.weeks[13]!.startsOn)).toBe("2027-04-05")
    expect(isoOf(cycle.endsOn)).toBe("2027-04-12")
  })

  it("plans one workout per session, banded around the baseline grade", () => {
    const cycle = generateCycle(1, dayOf("2027-01-04"), settings)
    const capacity = cycle.weeks[0]!.workouts
    expect(capacity.map((w) => [w.type, w.low, w.high])).toEqual([
      ["FourByFours", "V2", "V3"],
      ["VolumeCircuit", "V1", "V3"],
      ["FourByFours", "V2", "V3"],
    ])
    expect(cycle.weeks[5]!.workouts.map((w) => [w.type, w.low, w.high])).toEqual([
      ["LimitBouldering", "V4", "V5"],
      ["Projecting", "V5", "V6"],
      ["VolumeCircuit", "V2", "V3"],
    ])
    expect(cycle.weeks[9]!.workouts[0]).toMatchObject({ type: "PowerBouldering", low: "V4", high: "V6" })
    expect(cycle.weeks[13]!.workouts[0]).toMatchObject({ type: "EasyVolume", low: "VB", high: "V1" })
  })

  it("holds grade bands to the ends of the scale", () => {
    const easy = generateCycle(1, dayOf("2027-01-04"), { ...settings, baselineGrade: "V0" })
    expect(easy.weeks[0]!.workouts[0]).toMatchObject({ low: "VB", high: "VB" })
    const hard = generateCycle(1, dayOf("2027-01-04"), { ...settings, baselineGrade: "V17" })
    expect(hard.weeks[5]!.workouts[1]).toMatchObject({ low: "V17", high: "V17" })
  })

  it("finds the week a date falls in", () => {
    const cycle = generateCycle(1, dayOf("2027-01-04"), settings)
    expect(weekOn(cycle, dayOf("2027-01-03"))).toBeUndefined()
    expect(weekOn(cycle, dayOf("2027-01-04"))?.week).toBe(1)
    expect(weekOn(cycle, dayOf("2027-01-10"))?.week).toBe(1)
    expect(weekOn(cycle, dayOf("2027-02-08"))?.phase).toBe("Strength")
    expect(weekOn(cycle, dayOf("2027-04-11"))?.week).toBe(14)
    expect(weekOn(cycle, dayOf("2027-04-12"))).toBeUndefined()
  })

  it("stores and sends days as YYYY-MM-DD, as before they were numbers", () => {
    expect(Schema.decodeSync(IsoDate)("2027-01-04")).toBe(dayOf("2027-01-04"))
    expect(Schema.encodeSync(IsoDate)(dayOf("2027-01-04"))).toBe("2027-01-04")
    expect(() => Schema.decodeSync(IsoDate)("Jan 4")).toThrow()
    // A cycle as it was stored before: every date a string.
    const cycle = generateCycle(1, dayOf("2027-01-04"), settings)
    const stored = Schema.encodeSync(Cycle)(cycle)
    expect(stored.startsOn).toBe("2027-01-04")
    expect(stored.endsOn).toBe("2027-04-12")
    expect(stored.weeks[13]!.startsOn).toBe("2027-04-05")
    expect(Schema.decodeUnknownSync(Cycle)(JSON.parse(JSON.stringify(stored)))).toEqual(cycle)
  })

  it("counts the weeks of a cycle already done", () => {
    const start = dayOf("2027-01-04")
    expect(weekIndexOn(start, dayOf("2027-01-03"))).toBe(-1)
    expect(weekIndexOn(start, dayOf("2027-01-04"))).toBe(0)
    expect(weekIndexOn(start, dayOf("2027-01-10"))).toBe(0)
    expect(weekIndexOn(start, dayOf("2027-01-20"))).toBe(2)
  })

  it("lets a revision change any week from the current one on, never a week already done", () => {
    // In week 7 (index 6), the second strength week: weeks 1-6 are done.
    expect(pastWeeksChanged(DEFAULT_WEEKS, { ...DEFAULT_WEEKS, power: 3 }, 6)).toBeNull()
    expect(pastWeeksChanged(DEFAULT_WEEKS, { ...DEFAULT_WEEKS, strength: 3 }, 6)).toBeNull()
    // Strength down to one week: week 6 stays strength, the current week turns to power.
    expect(pastWeeksChanged(DEFAULT_WEEKS, { capacity: 5, strength: 1, power: 7, deload: 1 }, 6)).toBeNull()
    expect(pastWeeksChanged(DEFAULT_WEEKS, { ...DEFAULT_WEEKS, capacity: 4 }, 6)).toBe(7)
    expect(pastWeeksChanged(DEFAULT_WEEKS, { ...DEFAULT_WEEKS, capacity: 6 }, 6)).toBe(7)
    // Before the cycle starts, everything may change.
    expect(pastWeeksChanged(DEFAULT_WEEKS, { capacity: 1, strength: 8, power: 8, deload: 0 }, -2)).toBeNull()
  })

  it("keeps the workouts of the weeks already done when the settings change", () => {
    const start = dayOf("2027-01-04")
    const before = generateCycle(1, start, settings)
    const harder = { ...settings, baselineGrade: "V6" } as const
    const weeks = revisedWeeks(before, start, harder, 2)
    expect(weeks).toHaveLength(14)
    expect(weeks[0]!.workouts).toEqual(before.weeks[0]!.workouts)
    expect(weeks[1]!.workouts).toEqual(before.weeks[1]!.workouts)
    expect(weeks[2]!.workouts).toEqual(generateCycle(1, start, harder).weeks[2]!.workouts)
    // Pushed back two weeks: the kept weeks take the new dates.
    const later = revisedWeeks(before, start + 14, settings, 1)
    expect(isoOf(later[0]!.startsOn)).toBe("2027-01-18")
    expect(later[0]!.workouts).toEqual(before.weeks[0]!.workouts)
  })

  describe("undulating", () => {
    const undulating = defaultsFor("Undulating", "V5", 3)
    if (undulating._tag !== "Undulating") throw new Error("expected Undulating")

    it("runs a block on one focus, then a deload", () => {
      expect(undulating).toMatchObject({ focus: "Strength", blockWeeks: 8, deloadWeeks: 1 })
      const cycle = generateCycle(1, dayOf("2027-01-04"), undulating)
      expect(cycleLength(undulating)).toBe(9)
      expect(cycle.weeks.map((w) => w.phase)).toEqual([...Array(8).fill("Strength"), "Deload"])
      expect(isoOf(cycle.endsOn)).toBe("2027-03-08")
      expect(cycle.weeks[8]!.workouts.every((w) => w.type === "EasyVolume" && w.maintains === undefined)).toBe(true)
    })

    it("spends about two thirds of each week on the focus, at least one session", () => {
      expect([1, 2, 3, 4, 5].map(focusSessions)).toEqual([1, 1, 2, 3, 3])
      for (const sessionsPerWeek of [1, 2, 3, 4, 5]) {
        const week = generateCycle(1, dayOf("2027-01-04"), { ...undulating, sessionsPerWeek }).weeks[0]!
        expect(week.workouts).toHaveLength(sessionsPerWeek)
        expect(week.workouts.filter((w) => w.maintains === undefined)).toHaveLength(focusSessions(sessionsPerWeek))
        expect(week.workouts.slice(0, focusSessions(sessionsPerWeek)).map((w) => w.type)).toEqual(
          ["LimitBouldering", "Projecting", "VolumeCircuit"].slice(0, focusSessions(sessionsPerWeek)),
        )
      }
    })

    it("keeps the other two qualities going, alternating week to week", () => {
      const weeks = generateCycle(1, dayOf("2027-01-04"), undulating).weeks
      // Three sessions: one keeps a quality, capacity then power then capacity.
      expect(weeks.slice(0, 4).map((w) => w.workouts[2]!.maintains)).toEqual(["Capacity", "Power", "Capacity", "Power"])
      expect(weeks[0]!.workouts[2]).toMatchObject({ type: "FourByFours", low: "V2", high: "V3" })
      expect(weeks[1]!.workouts[2]).toMatchObject({ type: "PowerBouldering", low: "V4", high: "V6" })
      // Five sessions: both every week, swapping order.
      const five = generateCycle(1, dayOf("2027-01-04"), { ...undulating, sessionsPerWeek: 5 }).weeks
      expect(five[0]!.workouts.slice(3).map((w) => w.maintains)).toEqual(["Capacity", "Power"])
      expect(five[1]!.workouts.slice(3).map((w) => w.maintains)).toEqual(["Power", "Capacity"])
    })

    it("moves the focus on each cycle: capacity, strength, power", () => {
      const after = (focus: "Capacity" | "Strength" | "Power") =>
        nextSettingsAfter({ ...undulating, focus })
      expect(after("Capacity")).toMatchObject({ focus: "Strength" })
      expect(after("Strength")).toMatchObject({ focus: "Power" })
      expect(after("Power")).toMatchObject({ focus: "Capacity", blockWeeks: 8, deloadWeeks: 1 })
      expect(nextSettingsAfter(settings)).toBe(settings)
    })

    it("fixes the focus once a week of the block is done, and never shortens the block below it", () => {
      expect(pastBlockWeeksChanged(undulating, { ...undulating, focus: "Power" }, 0)).toBeNull()
      expect(pastBlockWeeksChanged(undulating, { ...undulating, focus: "Power" }, 1)).toBe(2)
      expect(pastBlockWeeksChanged(undulating, { ...undulating, blockWeeks: 6, deloadWeeks: 2 }, 6)).toBeNull()
      expect(pastBlockWeeksChanged({ ...undulating, blockWeeks: 6 }, { ...undulating, blockWeeks: 7 }, 7)).toBe(8)
      expect(pastBlockWeeksChanged(undulating, { ...undulating, blockWeeks: 6 }, 7)).toBe(8)
    })
  })

  it("reads settings stored before plan types as Linear, and stores the type from now on", () => {
    const legacy = { baselineGrade: "V5", sessionsPerWeek: 3, weeks: DEFAULT_WEEKS }
    expect(Schema.decodeUnknownSync(CycleSettings)(legacy)).toEqual(settings)
    expect(Schema.encodeSync(CycleSettings)(settings)).toEqual({ _tag: "Linear", ...legacy })
    const undulating = defaultsFor("Undulating", "V5", 3)
    expect(Schema.decodeSync(CycleSettings)(Schema.encodeSync(CycleSettings)(undulating))).toEqual(undulating)
  })
})
