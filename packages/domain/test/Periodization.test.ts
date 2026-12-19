import { describe, expect, it } from "@effect/vitest"
import * as Schema from "effect/Schema"
import {
  Cycle,
  DEFAULT_WEEKS,
  dayOf,
  generateCycle,
  IsoDate,
  isoOf,
  phasesOf,
  totalWeeks,
  weekOn,
} from "../src/Training/Periodization.ts"

const settings = { baselineGrade: "V5", sessionsPerWeek: 3, weeks: DEFAULT_WEEKS } as const

describe("Periodization", () => {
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
})
