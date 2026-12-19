import { describe, expect, it } from "@effect/vitest"
import stack from "../alchemy.run.ts"

describe("alchemy.run.ts", () => {
  // Importing the stack must not deploy anything: it only describes the program.
  it("exports the eve-factory stack", () => {
    expect(stack.stackName).toBe("eve-factory")
  })
})
