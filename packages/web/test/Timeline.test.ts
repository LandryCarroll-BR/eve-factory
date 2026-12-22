import type { Phase } from "@climb/domain/Training/Periodization"
import { describe, expect, it } from "vitest"
import { runsOf } from "../src/Timeline.ts"

const cycle: ReadonlyArray<Phase> = [
  ...Array<Phase>(5).fill("Capacity"),
  ...Array<Phase>(4).fill("Strength"),
  ...Array<Phase>(4).fill("Power"),
  "Deload",
]

describe("runsOf", () => {
  it("groups a phase's weeks on one row", () => {
    expect(runsOf(cycle, 14)).toEqual([
      { phase: "Capacity", start: 0, length: 5 },
      { phase: "Strength", start: 5, length: 4 },
      { phase: "Power", start: 9, length: 4 },
      { phase: "Deload", start: 13, length: 1 },
    ])
  })

  it("splits a run where the grid wraps to a new row", () => {
    expect(runsOf(cycle, 7)).toEqual([
      { phase: "Capacity", start: 0, length: 5 },
      { phase: "Strength", start: 5, length: 2 },
      { phase: "Strength", start: 7, length: 2 },
      { phase: "Power", start: 9, length: 4 },
      { phase: "Deload", start: 13, length: 1 },
    ])
  })
})
