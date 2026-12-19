import { expect, it } from "vitest"

// Scratch test for the CI-fix limit smoke test. It fails on purpose.
it("fails on purpose", () => {
  expect(1 + 1).toBe(3)
})
