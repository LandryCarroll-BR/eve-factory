import { describe, expect, it } from "vitest"
import { appUrl, appWorkerName, isPreviewStage, previewStage } from "../stages.ts"

describe("stages", () => {
  it("gives prod its short, permanent URL", () => {
    expect(appUrl("prod")).toBe("https://climb-log.carroll-landry.workers.dev")
  })

  it("gives each PR its own preview URL", () => {
    expect(previewStage(42)).toBe("pr-42")
    expect(appUrl(previewStage(42))).toBe("https://climb-log-pr-42.carroll-landry.workers.dev")
  })

  it.each(["pr-1", "pr-12345"])("treats %s as a preview", (stage) => {
    expect(isPreviewStage(stage)).toBe(true)
  })

  it.each(["prod", "dev", "pr-", "pr-x", "my-pr-1", "pr-1-x"])("doesn't treat %s as a preview", (stage) => {
    expect(isPreviewStage(stage)).toBe(false)
  })

  it.each(["live_landry_local", "Feature/Wall.Angle", "x".repeat(80), previewStage(999_999)])(
    "makes %s's Worker name a valid DNS label",
    (stage) => {
      expect(appWorkerName(stage)).toMatch(/^[a-z][a-z0-9-]{0,62}$/)
      expect(appWorkerName(stage)).not.toMatch(/-$/)
    },
  )
})
