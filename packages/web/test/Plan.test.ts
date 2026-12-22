import * as Domain from "@alchemy.run/domain"
import { climber } from "@climb/domain/Actor"
import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { ClimberApi } from "@climb/domain/ClimberApi.api"
import { Climbing, ClimbingHandlers } from "@climb/domain/Climbing.model"
import { CurrentActor } from "@climb/domain/CurrentActor.context"
import { SignedIn } from "@climb/domain/SignedIn.middleware"
import { dayAt, DEFAULT_WEEKS, isoOf } from "@climb/domain/Training/Periodization"
import { it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Layer from "effect/Layer"
import { Component, Router } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator } from "effect/ui/testing"
import { TestHost } from "effect/ui/testing"
import { expect } from "vitest"
import { App, AppRoute, appRouterOptions } from "../src/App.ts"
import { ClimbingUI } from "../src/Climbing.ts"

/** The whole model in memory, with every call signed in as the climber. */
const Client = ClimberApi.layerClientInProcess.pipe(
  Layer.provide(
    Layer.merge(
      Climbing.layer(ClimbingHandlers).pipe(Layer.provide(Domain.InMemory)),
      Layer.succeed(SignedIn, (effect) => Effect.provideService(effect, CurrentActor, climber("me"))),
    ),
  ),
)
const layers = Layer.mergeAll(Client, TestHost.layer(), FetchHttpClient.layer, Router.memory({ ...appRouterOptions, history: Router.memoryHistory("/plan") }))

const climberId = ClimberId.make("me")
const settings = { baselineGrade: "V5", sessionsPerWeek: 3, weeks: DEFAULT_WEEKS } as const

/** The app on the Plan tab. */
const openApp = Effect.gen(function* () {
  const client = yield* ClimberApi.Client
  const today = dayAt(Date.now())
  const play = yield* HtmlPlay.make(
    App.pipe(Component.provide(ClimbingUI.layer.pipe(Layer.provide(Layer.succeed(ClimberApi.Client, client))))),
    Router.props(AppRoute).pipe(Effect.map(({ route }) => ({ route, climberId, name: "Sam Climber", seed: "test", today: isoOf(today) }))),
  )
  const button = (name: string | RegExp) => HtmlLocator.role("button", { name })
  return { client, play, button, today, click: (name: string | RegExp) => play.click(button(name)) }
})

/** The app on the Plan tab, in week 3 of a default undulating cycle (a strength block). */
const inUndulatingWeekThree = Effect.gen(function* () {
  const client = yield* ClimberApi.Client
  const today = dayAt(Date.now())
  yield* client.StartTrainingPlan({ climberId, startsOn: today, baselineGrade: "V5", sessionsPerWeek: 3, type: "Undulating" })
  yield* client.ReviseCurrentCycle({
    climberId,
    startsOn: today - 14,
    settings: { _tag: "Undulating", baselineGrade: "V5", sessionsPerWeek: 3, focus: "Strength", blockWeeks: 8, deloadWeeks: 1 },
  })
  const app = yield* openApp
  yield* app.play.expect(HtmlLocator.role("heading", { name: "Undulating" })).toExist()
  return app
})

/** The app on the Plan tab, in week 7 of a default cycle: the capacity weeks are done. */
const inWeekSeven = Effect.gen(function* () {
  const client = yield* ClimberApi.Client
  const today = dayAt(Date.now())
  yield* client.StartTrainingPlan({ climberId, startsOn: today, ...settings })
  yield* client.ReviseCurrentCycle({ climberId, startsOn: today - 42, settings: { _tag: "Linear", ...settings } })
  const play = yield* HtmlPlay.make(
    App.pipe(Component.provide(ClimbingUI.layer.pipe(Layer.provide(Layer.succeed(ClimberApi.Client, client))))),
    Router.props(AppRoute).pipe(Effect.map(({ route }) => ({ route, climberId, name: "Sam Climber", seed: "test", today: isoOf(today) }))),
  )
  const button = (name: string | RegExp) => HtmlLocator.role("button", { name })
  yield* play.expect(HtmlLocator.role("heading", { name: "Linear" })).toExist()
  return { client, play, button, click: (name: string | RegExp) => play.click(button(name)) }
})

it.live("marks each phase with its icon, and names each phase under its weeks", () =>
  Effect.gen(function* () {
    const { play } = yield* inWeekSeven
    const icon = (phase: string) =>
      Locator.and(Locator.className("phase-icon"), Locator.className(`phase-${phase}`), Locator.attr("aria-hidden", "true"))
    // The phase counts: an icon beside each number, not color alone.
    const counts = Locator.className("counts")
    for (const phase of ["capacity", "strength", "power", "deload"]) {
      yield* play.expect(Locator.inside(counts, icon(phase))).toHaveCount(1)
    }
    // Under the timeline, each run of a phase's weeks is named (in both the 7 and 14 column layouts).
    const run = (phase: string) => Locator.and(Locator.className("phase-run"), Locator.className("at-14"), Locator.className(`phase-${phase}`))
    yield* play.expect(run("capacity")).toHaveText("Capacity")
    yield* play.expect(run("strength")).toHaveText("Strength")
  }).pipe(Effect.provide(layers)))

it.live("edits phase lengths in a sheet, within 12-17 weeks, keeping finished phases", () =>
  Effect.gen(function* () {
    const { client, play, button, click } = yield* inWeekSeven
    yield* play.expect(HtmlLocator.role("main")).toHaveText(/Week 7 of 14/)
    yield* click(/^Phases/)
    const sheet = HtmlLocator.role("dialog", { name: "Phases" })
    yield* play.expect(sheet).toExist()
    // Capacity is done: neither of its buttons moves it.
    yield* play.expect(button("Fewer Capacity weeks")).toBeDisabled()
    yield* play.expect(button("More Capacity weeks")).toBeDisabled()
    // Unchanged, so nothing to save.
    yield* play.expect(button("Save")).toBeDisabled()

    for (let i = 0; i < 4; i++) yield* click("More Power weeks")
    yield* play.expect(sheet).toHaveText(/remove 1 week/)
    yield* play.expect(button("Save")).toBeDisabled()
    yield* click("Fewer Power weeks")
    yield* play.expect(sheet).toHaveText(/17 weeks · ends/)
    yield* click("Save")

    yield* play.expect(HtmlLocator.role("status")).toHaveText("Phases set: 17 weeks.")
    yield* play.expect(sheet).toHaveCount(0)
    yield* play.expect(HtmlLocator.role("main")).toHaveText(/Week 7 of 17/)
    const dashboard = yield* client.ClimberDashboard.get(climberId)
    expect(dashboard?.plan?.current.settings).toMatchObject({ weeks: { ...DEFAULT_WEEKS, power: 7 } })
    expect(dashboard?.plan?.next).toMatchObject({ weeks: { ...DEFAULT_WEEKS, power: 7 } })
  }).pipe(Effect.scoped, Effect.provide(layers)),
)

it.live("saves a new baseline and sessions per week as soon as they're picked", () =>
  Effect.gen(function* () {
    const { client, play } = yield* inWeekSeven
    yield* play.change(HtmlLocator.label("Baseline"), "V6")
    yield* play.expect(HtmlLocator.role("status")).toHaveText("Baseline set to V6.")
    yield* play.change(HtmlLocator.label("Sessions / week"), "4")
    yield* play.expect(HtmlLocator.role("status")).toHaveText("4 sessions a week.")
    const plan = (yield* client.ClimberDashboard.get(climberId))?.plan
    expect(plan?.current.settings).toMatchObject({ baselineGrade: "V6", sessionsPerWeek: 4 })
    // The weeks already done keep the workouts they were planned with.
    expect(plan?.current.weeks[0]!.workouts).toHaveLength(3)
    expect(plan?.current.weeks[6]!.workouts).toHaveLength(4)
  }).pipe(Effect.scoped, Effect.provide(layers)),
)

it.live("moves the start date, and explains one that would end the cycle in the past", () =>
  Effect.gen(function* () {
    const { play } = yield* inWeekSeven
    const today = dayAt(Date.now())
    // Pushed back two weeks after time off: now in week 5.
    yield* play.change(HtmlLocator.label("Start date"), isoOf(today - 28))
    yield* play.expect(HtmlLocator.role("status")).toHaveText(/Cycle starts/)
    yield* play.expect(HtmlLocator.role("main")).toHaveText(/Week 5 of 14/)
    // Fourteen weeks back, the cycle would have ended today.
    yield* play.change(HtmlLocator.label("Start date"), isoOf(today - 98))
    yield* play.expect(HtmlLocator.role("alert")).toHaveText(/which has passed/)
    yield* play.expect(HtmlLocator.role("main")).toHaveText(/Week 5 of 14/)
  }).pipe(Effect.scoped, Effect.provide(layers)),
)

it.live("sets up an undulating plan from the type picker", () =>
  Effect.gen(function* () {
    const { client, play, click } = yield* openApp
    const undulating = HtmlLocator.role("radio", { name: /Undulating/ })
    yield* play.expect(HtmlLocator.role("radio", { name: /Linear/ })).toBeChecked()
    yield* play.expect(HtmlLocator.role("form")).toHaveText(/14-week cycle/)
    yield* play.click(undulating)
    yield* play.expect(undulating).toBeChecked()
    yield* play.expect(HtmlLocator.role("form")).toHaveText(/9-week block/)
    yield* click("Start plan")
    yield* play.expect(HtmlLocator.role("heading", { name: "Undulating" })).toExist()
    yield* play.expect(HtmlLocator.label("Type")).toHaveValue("Undulating")
    const plan = (yield* client.ClimberDashboard.get(climberId))?.plan
    expect(plan?.current.settings).toMatchObject({ _tag: "Undulating", focus: "Strength", blockWeeks: 8 })
    expect(plan?.next).toMatchObject({ _tag: "Undulating", focus: "Power" })
  }).pipe(Effect.scoped, Effect.provide(layers)),
)

it.live("switches type only after a warning that it ends the cycle today", () =>
  Effect.gen(function* () {
    const { client, play, click } = yield* inWeekSeven
    yield* play.change(HtmlLocator.label("Type"), "Undulating")
    const dialog = HtmlLocator.role("alertdialog", { name: "Switch to Undulating?" })
    yield* play.expect(dialog).toHaveText(/ends the current cycle today \(week 7 of 14\)/)
    yield* click("Cancel")
    yield* play.expect(dialog).toHaveCount(0)
    expect((yield* client.ClimberDashboard.get(climberId))?.plan?.current.number).toBe(1)

    yield* play.change(HtmlLocator.label("Type"), "Undulating")
    yield* click("End cycle and switch")
    yield* play.expect(HtmlLocator.role("status")).toHaveText("Switched to Undulating: the new plan starts today.")
    yield* play.expect(HtmlLocator.role("heading", { name: "Undulating" })).toExist()
    yield* play.expect(HtmlLocator.role("main")).toHaveText(/Week 1 of 9/)
    const plan = (yield* client.ClimberDashboard.get(climberId))?.plan
    expect(plan?.current.settings).toMatchObject({ _tag: "Undulating", baselineGrade: "V5", sessionsPerWeek: 3 })
  }).pipe(Effect.scoped, Effect.provide(layers)),
)

it.live("keeps an undulating block's focus once it has begun, and picks the next one", () =>
  Effect.gen(function* () {
    const { client, play, button, click } = yield* inUndulatingWeekThree
    yield* play.expect(HtmlLocator.label("Focus")).toBeDisabled()
    yield* play.change(HtmlLocator.label("Next focus"), "Capacity")
    yield* play.expect(HtmlLocator.role("status")).toHaveText("Next cycle focuses on capacity.")
    yield* play.expect(HtmlLocator.role("main")).toHaveText(/focused on capacity/)

    yield* click(/^Block/)
    const sheet = HtmlLocator.role("dialog", { name: "Block" })
    yield* play.expect(sheet).toExist()
    yield* click("More block weeks")
    yield* click("More block weeks")
    yield* play.expect(button("More block weeks")).toBeDisabled()
    yield* click("Save")
    yield* play.expect(HtmlLocator.role("status")).toHaveText("Block set: 11 weeks.")
    const plan = (yield* client.ClimberDashboard.get(climberId))?.plan
    expect(plan?.current.settings).toMatchObject({ focus: "Strength", blockWeeks: 10, deloadWeeks: 1 })
    expect(plan?.next).toMatchObject({ focus: "Capacity", blockWeeks: 10 })
  }).pipe(Effect.scoped, Effect.provide(layers)),
)
