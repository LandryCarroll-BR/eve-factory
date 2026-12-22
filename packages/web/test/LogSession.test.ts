import * as Domain from "@alchemy.run/domain"
import { climber } from "@climb/domain/Actor"
import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { ClimberApi } from "@climb/domain/ClimberApi.api"
import { Climbing, ClimbingHandlers } from "@climb/domain/Climbing.model"
import { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import { ProblemId } from "@climb/domain/ClimbSession/Problem"
import { dayAt, isoOf } from "@climb/domain/Training/Periodization"
import { CurrentActor } from "@climb/domain/CurrentActor.context"
import { SignedIn } from "@climb/domain/SignedIn.middleware"
import { it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as Layer from "effect/Layer"
import * as TestClock from "effect/testing/TestClock"
import { Component, Router } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"
import { expect } from "vitest"
import { App, AppRoute, appRouterOptions } from "../src/App.ts"
import { ClimbingUI } from "../src/Climbing.ts"
import { notice } from "./kit.ts"
import { LogSession, type PlannedSession } from "../src/LogSession.ts"
import { memoryRestStore, RestStore } from "../src/rest.ts"

/** The whole model in memory, with every call signed in as the climber. */
const Client = ClimberApi.layerClientInProcess.pipe(
  Layer.provide(
    Layer.merge(
      Climbing.layer(ClimbingHandlers).pipe(Layer.provide(Domain.InMemory)),
      Layer.succeed(SignedIn, (effect) => Effect.provideService(effect, CurrentActor, climber("me"))),
    ),
  ),
)

const sessionId = ClimbSessionId.make("s-1")
/** What the last log did. `<output>` is a status too, so find it by its class. */
const loggedStatus = Locator.attr("class", "status")

/** Rest is kept in memory, fresh for each test. */
const Rests = Layer.sync(RestStore, memoryRestStore)
const testLayers = Layer.mergeAll(Client, TestHost.layer(), FetchHttpClient.layer, Rests)
const router = (history = Router.memoryHistory()) => Router.memory({ ...appRouterOptions, history })
const appLayers = (history?: ReturnType<typeof Router.memoryHistory>) => Layer.merge(testLayers, router(history))

const climberId = ClimberId.make("me")
/** The sections are links in the tab bar; everything else pressed here is a button. */
const TABS: ReadonlyArray<string> = ["Today", "Log", "Plan", "Progress"]
const control = (name: string) => HtmlLocator.role(TABS.includes(name) ? "link" : "button", { name })
const mountApp = (today = "2027-01-05") => Effect.gen(function* () {
  const client = yield* ClimberApi.Client
  const play = yield* HtmlPlay.make(
    App.pipe(Component.provide(ClimbingUI.layer.pipe(Layer.provide(Layer.succeed(ClimberApi.Client, client))))),
    Router.props(AppRoute).pipe(Effect.map(({ route }) => ({ route, climberId, name: "Sam Climber", seed: "test", today }))),
  )
  const click = (name: string) => play.click(control(name))
  /** Pick an action from the page's ⋯ menu. */
  const menu = (name: string) => Effect.gen(function* () {
    yield* click("More actions")
    yield* play.click(HtmlLocator.role("menuitem", { name }))
  })
  /** Pick an item from the avatar's account menu. */
  const account = (name: string) => Effect.gen(function* () {
    yield* click("Account: Sam Climber")
    yield* play.click(HtmlLocator.role("menuitem", { name }))
  })
  const section = (name: string) => Effect.gen(function* () {
    yield* play.expect(HtmlLocator.role("heading", { name: name === "Log" ? "Session" : name })).toExist()
    yield* play.expect(control(name)).toHaveAttribute("aria-current", "page")
  })
  return { play, click, menu, account, section }
})

// Memory history sees the path inside the browser's hash.
for (const [url, tab, content] of [
  ["/", "Today", /Start an unplanned session/],
  ["/plan", "Plan", /Next cycle/],
  ["/progress", "Progress", /Finish a session to see/],
  ["/log/stale", "Today", /Start an unplanned session/],
] as const) {
  it.live(`loads and reloads ${url} on ${tab}`, () => {
    const history = Router.memoryHistory(url)
    const check = Effect.gen(function* () {
      const client = yield* ClimberApi.Client
      yield* client.StartTrainingPlan({ climberId, startsOn: dayAt(Date.now()), baselineGrade: "V4", sessionsPerWeek: 3 })
      const { play, section } = yield* mountApp()
      yield* section(tab)
      yield* play.expect(HtmlLocator.role("main")).toHaveText(content)
    })
    return Effect.gen(function* () {
      yield* check.pipe(Effect.scoped, Effect.provide(appLayers(history)))
      yield* check.pipe(Effect.scoped, Effect.provide(appLayers(history)))
    })
  })
}

it.live("offers Setup, prefilled with the stopped plan's settings, to start again", () =>
  Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    const today = dayAt(Date.now())
    const weeks = { capacity: 6, strength: 3, power: 4, deload: 2 } as const
    yield* client.StartTrainingPlan({ climberId, startsOn: today - 3, baselineGrade: "V6", sessionsPerWeek: 4, weeks })

    const { play, click, section } = yield* mountApp(isoOf(today))
    const setup = HtmlLocator.role("form", { name: "Start a training plan" })
    yield* click("Plan")
    yield* section("Plan")
    yield* play.expect(HtmlLocator.role("heading", { name: "Linear" })).toExist()
    yield* play.expect(setup).toHaveCount(0)
    const stopDialog = HtmlLocator.role("alertdialog", { name: "Stop the plan?" })
    yield* click("Stop plan")
    yield* play.expect(stopDialog).toExist()
    yield* play.click(Locator.inside(stopDialog, HtmlLocator.role("button", { name: "Stop plan" })))
    yield* play.expect(HtmlLocator.role("button", { name: "Stop plan" })).toHaveCount(0)

    yield* play.expect(setup).toExist()
    yield* play.expect(HtmlLocator.role("radio", { name: /Linear/ })).toBeChecked()
    yield* play.expect(HtmlLocator.role("combobox", { name: "Hardest grade you send reliably" })).toHaveText("V6")
    yield* play.expect(HtmlLocator.role("combobox", { name: "Gym sessions per week" })).toHaveText("4")
    yield* play.expect(setup).toHaveText(/15-week cycle/)
    yield* click("Today")
    yield* play.expect(setup).toExist()

    yield* click("Start plan")
    yield* click("Plan")
    yield* section("Plan")
    yield* play.expect(HtmlLocator.role("heading", { name: "Linear" })).toExist()
    yield* play.expect(setup).toHaveCount(0)
    const dashboard = yield* client.ClimberDashboard.get(climberId)
    expect(dashboard?.plan).toMatchObject({
      status: "Active",
      current: { number: 2, startsOn: today, settings: { baselineGrade: "V6", sessionsPerWeek: 4, weeks } },
    })
  }).pipe(Effect.scoped, Effect.provide(appLayers())),
)

it.live("prefills Setup with Undulating after an undulating plan stops", () =>
  Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    const today = dayAt(Date.now())
    yield* client.StartTrainingPlan({ climberId, startsOn: today, baselineGrade: "V3", sessionsPerWeek: 2, type: "Undulating" })
    yield* client.StopTrainingPlan({ climberId })

    const { play } = yield* mountApp(isoOf(today))
    yield* play.expect(HtmlLocator.role("radio", { name: /Undulating/ })).toBeChecked()
    yield* play.expect(HtmlLocator.role("combobox", { name: "Hardest grade you send reliably" })).toHaveText("V3")
    yield* play.expect(HtmlLocator.role("combobox", { name: "Gym sessions per week" })).toHaveText("2")
  }).pipe(Effect.scoped, Effect.provide(appLayers())),
)

it.live("keeps content and feedback aligned across tab clicks, Back and Forward", () => {
  const history = Router.memoryHistory()
  const sent: Array<unknown> = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push(await new Request(input, init).json())
    return Response.json({ number: 42, url: "https://github.com/x/y/issues/42" }, { status: 201 })
  }) as typeof globalThis.fetch
  const feedbackClient = Layer.effect(
    HttpClient.HttpClient,
    Effect.map(HttpClient.HttpClient, HttpClient.mapRequest(HttpClientRequest.prependUrl("http://climb.test"))),
  ).pipe(Layer.provide(FetchHttpClient.layer), Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)))
  return Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    yield* client.StartTrainingPlan({ climberId, startsOn: dayAt(Date.now()), baselineGrade: "V4", sessionsPerWeek: 3 })
    const { play, click, account, section } = yield* mountApp()
    const check = (tab: string, content: RegExp) => Effect.gen(function* () {
      yield* section(tab)
      yield* play.expect(HtmlLocator.role("main")).toHaveText(content)
      yield* play.expect(HtmlLocator.role("alert")).toHaveCount(0)
      yield* account("Send feedback")
      yield* play.type(HtmlLocator.label("What would make Ascent better?"), "Test note")
      yield* click("Send")
      yield* play.expect(notice).toHaveText(/Filed as #42/)
      expect(sent.shift()).toEqual({ text: "Test note", tab })
      // Leave an error visible to check the next navigation clears it.
      yield* account("Send feedback")
      yield* click("Send")
      yield* play.expect(HtmlLocator.role("alert")).toHaveText("Write something first.")
    })
    yield* check("Today", /Start an unplanned session/)
    yield* click("Plan")
    yield* check("Plan", /Next cycle/)
    yield* click("Plan")
    yield* click("Progress")
    yield* check("Progress", /Finish a session to see/)
    yield* click("Today")
    yield* check("Today", /Start an unplanned session/)
    expect(history.entries()).toEqual(["/", "/plan", "/progress", "/"])
    history.go(-1)
    yield* check("Progress", /Finish a session to see/)
    history.go(-1)
    yield* check("Plan", /Next cycle/)
    history.go(1)
    yield* check("Progress", /Finish a session to see/)
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Client, TestHost.layer(), feedbackClient, router(history))))
})

for (const afterBack of [false, true]) {
  it.live(`refreshing ${afterBack ? "after Back from Today" : "directly from Log"} restores Plan and allows Resume`, () => {
    const history = Router.memoryHistory("/plan")
    return Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const { click, section } = yield* mountApp()
        yield* click("Just log a session")
        yield* section("Log")
        if (afterBack) {
          yield* click("Today")
          yield* section("Today")
          history.go(-1)
          yield* section("Plan")
        }
        expect(history.current().url).toBe("/plan")
      }).pipe(Effect.scoped, Effect.provide(router(history)))

      // A fresh router reads the same Plan entry, including any saved model.
      yield* Effect.gen(function* () {
        const { play, click, menu, section } = yield* mountApp()
        yield* section("Plan")
        yield* play.expect(HtmlLocator.role("link", { name: "Log" })).toHaveCount(0)
        yield* click("Today")
        yield* click("Resume")
        yield* section("Log")
        yield* menu("Delete session")
        yield* play.expect(HtmlLocator.role("alertdialog", { name: "Delete this session?" })).toExist()
        history.go(-1)
        yield* section("Plan")
        yield* click("Log")
        yield* play.expect(HtmlLocator.role("button", { name: "Confirm delete" })).toHaveCount(0)
      }).pipe(Effect.scoped, Effect.provide(router(history)))
    }).pipe(Effect.provide(testLayers))
  })
}

for (const finish of [true, false]) {
  it.live(`keeps Log temporary and routes after ${finish ? "finish" : "delete"}`, () => {
    const history = Router.memoryHistory("/plan")
    return Effect.gen(function* () {
      const { play, click, menu, section } = yield* mountApp()
      yield* click("Just log a session")
      yield* section("Log")
      yield* click("Plan")
      yield* section("Plan")
      expect(history.entries()).toEqual(["/plan"])
      yield* click("Today")
      yield* click("Resume")
      yield* section("Log")
      yield* click("Plan")
      yield* click("Log")
      yield* section("Log")
      if (finish) {
        yield* menu("Finish session")
        yield* play.expect(HtmlLocator.role("dialog", { name: "Finish session" })).toExist()
        yield* click("Save session")
      } else {
        yield* menu("Delete session")
        yield* click("Confirm delete")
      }
      if (finish) {
        // Finishing ends on the session's recap, under Progress.
        yield* play.expect(HtmlLocator.role("heading", { name: "Session recap" })).toExist()
        yield* play.expect(HtmlLocator.role("link", { name: "Progress" })).toHaveAttribute("aria-current", "page")
        yield* play.expect(HtmlLocator.role("region", { name: "Session summary" })).toHaveText(/Unplanned session[\s\S]*RPE 7/)
      } else {
        yield* section("Today")
        yield* play.expect(notice).toHaveText("Session deleted.")
      }
      expect(history.entries()).toEqual(["/plan", "/", "/plan", finish ? "/sessions/test%3A0" : "/"])
      history.go(-1)
      yield* section("Plan")
      yield* play.expect(HtmlLocator.role("link", { name: "Log" })).toHaveCount(0)
    }).pipe(Effect.scoped, Effect.provide(appLayers(history)))
  })
}

for (const finished of [false, true]) {
  it.live(`can cancel or confirm deletion of ${finished ? "a finished" : "an open"} session without a plan`, () =>
    Effect.gen(function* () {
      const client = yield* ClimberApi.Client
      yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: null })
      if (finished) yield* client.FinishClimbSession({ sessionId, rpe: 6, notes: null })
      const { play } = yield* mountApp("2027-01-05")
      const click = (name: string) => play.click(control(name))
      if (finished) yield* click("Progress")
      yield* click("Delete session")
      yield* click("Cancel")
      yield* click("Delete session")
      yield* click("Confirm delete")
      yield* play.expect(HtmlLocator.role("main")).toHaveText(finished ? /Finish a session to see/ : /Just log a session/)
      yield* play.expect(notice).toHaveText("Session deleted.")
    }).pipe(Effect.scoped, Effect.provide(appLayers())),
  )
}

for (const grade of [null, "V10"] as const) {
  it.live(`shows ${grade ?? "—"} as the hardest send in Progress`, () =>
    Effect.gen(function* () {
      const client = yield* ClimberApi.Client
      const now = new Date()
      yield* client.StartTrainingPlan({ climberId, startsOn: dayAt(now.getTime()), baselineGrade: "V4", sessionsPerWeek: 3 })
      yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: null })
      if (grade !== null) {
        yield* client.LogProblem({
          sessionId,
          problem: { problemId: ProblemId.make("p-1"), grade, attempts: 2, outcome: "Send", styles: [] },
        })
      }
      yield* client.FinishClimbSession({ sessionId, rpe: 6, notes: null })
      const { play } = yield* mountApp(now.toISOString().slice(0, 10))
      yield* play.click(HtmlLocator.role("link", { name: "Progress" }))
      yield* play.expect(HtmlLocator.role("main")).toHaveText(grade === null ? /—\s*hardest/ : /V10\s*hardest/)
    }).pipe(Effect.scoped, Effect.provide(appLayers())),
  )
}

it.live("numbers this week's sessions and checks off the done one, with Resume on the open one", () =>
  Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    const now = new Date()
    yield* client.StartTrainingPlan({ climberId, startsOn: dayAt(now.getTime()), baselineGrade: "V6", sessionsPerWeek: 4 })
    yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: { cycle: 1, week: 1, slot: 0 } })
    yield* client.FinishClimbSession({ sessionId, rpe: 6, notes: null })
    const open = ClimbSessionId.make("s-2")
    yield* client.StartClimbSession({ sessionId: open, climberId, plannedWorkout: { cycle: 1, week: 1, slot: 2 } })
    const { play } = yield* mountApp(now.toISOString().slice(0, 10))
    const slot = (n: number) => HtmlLocator.role("listitem", { name: `Session ${n}` })
    const buttonIn = (n: number, name: string) => Locator.inside(slot(n), HtmlLocator.role("button", { name }))
    yield* play.expect(HtmlLocator.role("main")).toHaveText(/1 of 4 sessions done/)
    yield* play.expect(slot(1)).toHaveText(/4x4s[\s\S]*Done ✓/)
    yield* play.expect(buttonIn(1, "Start")).toHaveCount(0)
    yield* play.expect(buttonIn(2, "Start")).toHaveCount(1)
    yield* play.expect(buttonIn(3, "Resume")).toHaveCount(1)
    yield* play.expect(buttonIn(4, "Start")).toHaveCount(1)
    yield* play.click(buttonIn(3, "Resume"))
    yield* play.expect(HtmlLocator.role("heading", { name: "Session" })).toExist()
  }).pipe(Effect.scoped, Effect.provide(appLayers())),
)

// Session recap

const recapHeading = HtmlLocator.role("heading", { name: "Session recap" })
const bestRibbon = Locator.attr("class", "best-ribbon")

it.live("ends a planned session on its recap: totals, grades, and where it leaves the week", () =>
  Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    const now = new Date()
    yield* client.StartTrainingPlan({ climberId, startsOn: dayAt(now.getTime()), baselineGrade: "V5", sessionsPerWeek: 3 })
    yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: { cycle: 1, week: 1, slot: 0 } })
    for (const [i, grade, outcome, attempts] of [[0, "V3", "Flash", 1], [1, "V4", "Send", 3], [2, "V4", "Project", 2]] as const) {
      yield* client.LogProblem({ sessionId, problem: { problemId: ProblemId.make(`p-${i}`), grade, attempts, outcome, styles: ["Crimp"] } })
    }
    const history = Router.memoryHistory()
    yield* Effect.gen(function* () {
      const { play, click, menu } = yield* mountApp(now.toISOString().slice(0, 10))
      yield* play.click(Locator.inside(HtmlLocator.role("listitem", { name: "Session 1" }), HtmlLocator.role("button", { name: "Resume" })))
      yield* menu("Finish session")
      yield* click("Save session")
      yield* play.expect(recapHeading).toExist()
      expect(history.current().url).toBe("/sessions/s-1")
      yield* play.expect(HtmlLocator.role("region", { name: "Session summary" })).toHaveText(/4x4s[\s\S]*Capacity[\s\S]*RPE 7/)
      yield* play.expect(HtmlLocator.role("region", { name: "Totals" })).toHaveText(/2\/3\s*sent[\s\S]*V4\s*hardest[\s\S]*6\s*attempts[\s\S]*67%/)
      yield* play.expect(HtmlLocator.role("listitem", { name: "V4: 0 flashed, 1 sent, 1 not sent" })).toExist()
      const plan = HtmlLocator.role("region", { name: "Your plan" })
      yield* play.expect(plan).toHaveText(/Week 1 of 14[\s\S]*1 of 3 sessions this week/)
      yield* play.expect(Locator.inside(plan, HtmlLocator.role("listitem", { name: "Session 1" }))).toHaveText(/This session/)
      yield* play.expect(plan).toHaveText(/Next: Volume circuit, V1–V3/)
      yield* play.expect(HtmlLocator.role("region", { name: "Notes" })).toHaveText(/Crimp ×3/)
      // A first session is nobody's best yet.
      yield* play.expect(bestRibbon).toHaveCount(0)
      yield* click("Done")
      yield* play.expect(HtmlLocator.role("heading", { name: "Today" })).toExist()
    }).pipe(Effect.scoped, Effect.provide(router(history)))
  }).pipe(Effect.provide(testLayers)),
)

it.live("reloads a recap, marks a new hardest send, and opens from Progress", () =>
  Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    const finish = (id: ClimbSessionId, grade: "V4" | "V6") => Effect.gen(function* () {
      yield* client.StartClimbSession({ sessionId: id, climberId, plannedWorkout: null })
      yield* client.LogProblem({ sessionId: id, problem: { problemId: ProblemId.make(`${id}-p`), grade, attempts: 2, outcome: "Send", styles: [] } })
      yield* client.FinishClimbSession({ sessionId: id, rpe: 8, notes: "Felt strong" })
    })
    yield* finish(ClimbSessionId.make("s-0"), "V4")
    yield* finish(sessionId, "V6")
    const history = Router.memoryHistory("/sessions/s-1")
    yield* Effect.gen(function* () {
      const { play } = yield* mountApp()
      yield* play.expect(recapHeading).toExist()
      yield* play.expect(HtmlLocator.role("region", { name: "Session summary" })).toHaveText(/New hardest send · V6/)
      yield* play.expect(HtmlLocator.role("region", { name: "Notes" })).toHaveText(/Felt strong/)
      yield* play.expect(HtmlLocator.role("region", { name: "This week" })).toHaveText(/2\s*sessions/)
    }).pipe(Effect.scoped, Effect.provide(router(history)))

    // The older session's row in Progress opens its recap, with no best.
    yield* Effect.gen(function* () {
      const { play, click } = yield* mountApp()
      yield* click("Progress")
      yield* play.click(HtmlLocator.role("button", { name: /1\/1 sent · V4/ }))
      yield* play.expect(recapHeading).toExist()
      yield* play.expect(bestRibbon).toHaveCount(0)
      expect(history.current().url).toBe("/sessions/s-0")
    }).pipe(Effect.scoped, Effect.provide(router(history)))
  }).pipe(Effect.provide(testLayers)),
)

it.live("deletes a session from its recap and goes back to Progress", () =>
  Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: null })
    yield* client.FinishClimbSession({ sessionId, rpe: 5, notes: null })
    const history = Router.memoryHistory("/sessions/s-1")
    yield* Effect.gen(function* () {
      const { play, click, menu } = yield* mountApp()
      yield* play.expect(recapHeading).toExist()
      yield* menu("Delete session")
      yield* click("Confirm delete")
      yield* play.expect(HtmlLocator.role("heading", { name: "Progress" })).toExist()
      yield* play.expect(notice).toHaveText("Session deleted.")
      expect(history.current().url).toBe("/progress")
    }).pipe(Effect.scoped, Effect.provide(router(history)))
  }).pipe(Effect.provide(testLayers)),
)

for (const [label, started] of [["an unknown", false], ["an open", true]] as const) {
  it.live(`shows ${label} session's recap URL without a recap`, () =>
    Effect.gen(function* () {
      const client = yield* ClimberApi.Client
      if (started) yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: null })
      const history = Router.memoryHistory("/sessions/s-1")
      yield* Effect.gen(function* () {
        const { play, click, section } = yield* mountApp()
        yield* play.expect(recapHeading).toExist()
        if (started) {
          yield* play.expect(HtmlLocator.role("main")).toHaveText(/Still in progress/)
          yield* click("Resume")
          yield* section("Log")
        } else {
          yield* play.expect(HtmlLocator.role("main")).toHaveText(/Session not found/)
          yield* click("Back to Today")
          yield* section("Today")
        }
      }).pipe(Effect.scoped, Effect.provide(router(history)))
    }).pipe(Effect.provide(testLayers)),
  )
}

it.live("moves focus within a group, keeps a grade selected and supports multiple styles", () =>
  Effect.gen(function* () {
    const { play, click } = yield* mountApp()
    const button = (name: string) => HtmlLocator.role("button", { name })
    yield* click("Just log a session")
    yield* click("V5")
    yield* click("V5")
    yield* play.expect(button("V5")).toHaveAttribute("aria-pressed", "true")
    yield* play.press("ArrowRight")
    yield* play.expect(button("V6")).toBeFocused()
    yield* play.expect(button("V6")).toHaveAttribute("aria-pressed", "false")
    yield* click("Crimp")
    yield* click("Roof")
    yield* play.expect(button("Crimp")).toHaveAttribute("aria-pressed", "true")
    yield* play.expect(button("Roof")).toHaveAttribute("aria-pressed", "true")
    yield* click("Roof")
    yield* play.expect(button("Roof")).toHaveAttribute("aria-pressed", "false")
  }).pipe(Effect.scoped, Effect.provide(appLayers())),
)

it.live("logs a problem, and the session list shows it", () =>
  Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    yield* client.StartClimbSession({ sessionId, climberId: ClimberId.make("me"), plannedWorkout: null })
    const play = yield* HtmlPlay.make(
      LogSession.pipe(
        Component.provide(ClimbingUI.layer.pipe(Layer.provide(Layer.succeed(ClimberApi.Client, client)))),
      ),
      { sessionId, seed: "test", planned: null, sheet: false, finishing: false, circuitSheet: false },
    )
    yield* play.click(HtmlLocator.role("button", { name: "V5" }))
    yield* play.click(HtmlLocator.role("button", { name: "More attempts" }))
    yield* play.click(HtmlLocator.role("button", { name: "More attempts" }))
    yield* play.click(HtmlLocator.role("button", { name: "Crimp" }))
    yield* play.click(HtmlLocator.role("button", { name: "Log V5 sent" }))
    yield* play.expect(HtmlLocator.role("list", { name: "Logged problems" })).toHaveText(/V5\s*Sent\s*3 tries · Crimp/)
    // Ready for the next problem: same grade, back to a flash.
    yield* play.expect(HtmlLocator.role("button", { name: "Log V5 flash" })).toHaveText("Log V5 flash")
    yield* play.expect(loggedStatus).toHaveText("Logged V5 · sent")
    yield* play.click(HtmlLocator.role("button", { name: "V6" }))
    yield* play.expect(loggedStatus).toHaveCount(0)
  }).pipe(Effect.scoped, Effect.provide(testLayers)),
)

// Guided workouts

const mountLog = (planned: PlannedSession) => Effect.gen(function* () {
  const client = yield* ClimberApi.Client
  const play = yield* HtmlPlay.make(
    LogSession.pipe(Component.provide(ClimbingUI.layer.pipe(Layer.provide(Layer.succeed(ClimberApi.Client, client))))),
    { sessionId, seed: "test", planned, sheet: false, finishing: false, circuitSheet: false },
  )
  const button = (name: string) => HtmlLocator.role("button", { name })
  return { play, click: (name: string) => play.click(button(name)), button }
})

const startSession = Effect.gen(function* () {
  const client = yield* ClimberApi.Client
  yield* client.StartClimbSession({ sessionId, climberId, plannedWorkout: { cycle: 1, week: 1, slot: 0 } })
  return client
})

const fourByFours: PlannedSession = {
  workout: { slot: 0, type: "FourByFours", low: "V3", high: "V4" },
  phase: "Capacity",
  baseline: "V6",
}

it.effect("guides a 4x4 round by round, rests between rounds, and resumes after a reload", () =>
  Effect.gen(function* () {
    const client = yield* startSession
    yield* Effect.gen(function* () {
      const { play, click, button } = yield* mountLog(fourByFours)
      const timer = HtmlLocator.role("timer", { name: "Rest" })
      yield* play.expect(HtmlLocator.role("region", { name: "Workout" })).toHaveText(/4x4s[\s\S]*V3–V4/)
      yield* play.expect(HtmlLocator.role("heading", { name: "Round 1/4" })).toExist()
      yield* click("Harder problem 1")
      yield* play.expect(HtmlLocator.role("listitem", { name: "Problem 1" })).toHaveText(/V4/)
      for (let i = 0; i < 3; i++) {
        yield* click("Sent")
        yield* play.expect(timer).toHaveCount(0)
      }
      yield* click("Fell")
      yield* play.expect(timer).toHaveText(/3:30/)
      // The rest controls belong to the rest stage, not the climbing action bar.
      const rest = Locator.className("rest-stage")
      const actionBar = Locator.className("action-bar")
      yield* play.expect(HtmlLocator.role("region", { name: "Workout" })).toHaveText(/Next #1 V4/)
      yield* play.expect(Locator.inside(rest, button("+30s"))).toExist()
      yield* play.expect(Locator.inside(rest, button("Skip"))).toExist()
      yield* play.expect(actionBar).toHaveCount(0)
      yield* TestClock.adjust("1 second")
      yield* play.expect(timer).toHaveText(/3:29/)
      yield* click("+30s")
      yield* play.expect(timer).toHaveText(/3:59/)
      yield* click("Skip")
      yield* play.expect(timer).toHaveCount(0)
      yield* play.expect(HtmlLocator.role("heading", { name: "Round 2/4" })).toExist()
      yield* play.expect(rest).toHaveCount(0)
      yield* play.expect(Locator.inside(actionBar, button("Sent"))).toExist()
      // A logged problem's grade is fixed.
      yield* play.expect(button("Easier problem 1")).toHaveCount(0)
    }).pipe(Effect.scoped)

    const detail = yield* client.ClimbSessionDetail.get(sessionId)
    expect(detail?.problems.map((p) => [p.grade, p.attempts, p.outcome])).toEqual([
      ["V4", 1, "Flash"], ["V3", 1, "Flash"], ["V4", 1, "Flash"], ["V4", 1, "Project"],
    ])

    // A fresh mount reads the round back from the logged problems.
    const { play } = yield* mountLog(fourByFours)
    yield* play.expect(HtmlLocator.role("heading", { name: "Round 2/4" })).toExist()
    yield* play.expect(HtmlLocator.role("listitem", { name: "Problem 1" })).toHaveText(/V4\s*1 lap · sent/)
  }).pipe(Effect.scoped, Effect.provide(testLayers)),
)

it.effect("finishes a 4x4 after four rounds", () =>
  Effect.gen(function* () {
    yield* startSession
    const { play, click } = yield* mountLog(fourByFours)
    for (let i = 0; i < 16; i++) {
      yield* click("Sent")
      if (i % 4 === 3 && i < 15) yield* click("Skip")
    }
    yield* play.expect(HtmlLocator.role("timer")).toHaveCount(0)
    yield* play.expect(HtmlLocator.role("status")).toHaveText(/Workout done/)
    yield* play.expect(HtmlLocator.role("button", { name: "Sent" })).toHaveCount(0)
    yield* play.expect(HtmlLocator.role("button", { name: "Finish session" })).toHaveCount(1)
  }).pipe(Effect.scoped, Effect.provide(testLayers)),
)

it.effect("works a limit problem attempt by attempt, with rest after each", () =>
  Effect.gen(function* () {
    const client = yield* startSession
    const { play, click } = yield* mountLog({
      workout: { slot: 0, type: "LimitBouldering", low: "V5", high: "V6" },
      phase: "Strength",
      baseline: "V6",
    })
    const timer = HtmlLocator.role("timer", { name: "Rest" })
    yield* play.expect(HtmlLocator.role("heading", { name: "Problem 1" })).toExist()
    yield* play.expect(HtmlLocator.role("button", { name: "V6" })).toHaveAttribute("aria-pressed", "true")
    yield* click("Fell")
    yield* play.expect(timer).toHaveText(/4:00/)
    yield* play.expect(HtmlLocator.role("region", { name: "Workout" })).toHaveText(/Next Attempt 2 · V6/)
    yield* TestClock.adjust("4 minutes")
    yield* play.expect(timer).toHaveCount(0)
    yield* play.expect(HtmlLocator.role("status")).toHaveText("Go!")
    yield* play.expect(HtmlLocator.role("heading", { name: "Attempt 2" })).toExist()
    yield* click("Fell")
    yield* play.expect(HtmlLocator.role("status")).toHaveCount(0)
    yield* click("Skip")
    yield* click("Sent")
    yield* click("Skip")
    yield* play.expect(HtmlLocator.role("heading", { name: "Problem 2" })).toExist()
    const detail = yield* client.ClimbSessionDetail.get(sessionId)
    expect(detail?.problems).toMatchObject([{ grade: "V6", attempts: 3, outcome: "Send" }])

    // Moving on from an unsent problem leaves it a project.
    yield* click("V7")
    yield* click("Fell")
    yield* click("Skip")
    yield* click("New problem")
    yield* play.expect(HtmlLocator.role("heading", { name: "Problem 3" })).toExist()
  }).pipe(Effect.scoped, Effect.provide(testLayers)),
)

it.effect("keeps resting by the clock across a hidden page, a reload, and the app being closed", () =>
  Effect.gen(function* () {
    yield* startSession
    const limit: PlannedSession = {
      workout: { slot: 0, type: "LimitBouldering", low: "V5", high: "V6" },
      phase: "Strength",
      baseline: "V6",
    }
    const timer = HtmlLocator.role("timer", { name: "Rest" })
    yield* Effect.gen(function* () {
      const { play, click } = yield* mountLog(limit)
      yield* click("Fell")
      yield* play.expect(timer).toHaveText(/4:00/)
      // Away in another app: back on the page, the time is where the clock says.
      yield* TestHost.setVisible(false)
      yield* TestClock.adjust("30 seconds")
      yield* TestHost.setVisible(true)
      yield* play.expect(timer).toHaveText(/3:30/)
      yield* click("+30s")
      yield* play.expect(timer).toHaveText(/4:00/)
    }).pipe(Effect.scoped)

    // Closed for a minute: a fresh mount picks the rest back up.
    yield* TestClock.adjust("1 minute")
    yield* Effect.gen(function* () {
      const { play } = yield* mountLog(limit)
      yield* play.expect(timer).toHaveText(/3:00/)
      yield* play.expect(HtmlLocator.role("button", { name: "Sent" })).toHaveCount(0)
    }).pipe(Effect.scoped)

    // Back after the rest ran out: time to climb.
    yield* TestClock.adjust("5 minutes")
    const { play, click } = yield* mountLog(limit)
    yield* play.expect(timer).toHaveCount(0)
    yield* play.expect(HtmlLocator.role("status")).toHaveText("Go!")
    yield* play.expect(HtmlLocator.role("heading", { name: "Attempt 2" })).toExist()

    // A skipped rest stays skipped after a reload.
    yield* click("Fell")
    yield* click("Skip")
    yield* Effect.gen(function* () {
      const { play } = yield* mountLog(limit)
      yield* play.expect(timer).toHaveCount(0)
      yield* play.expect(HtmlLocator.role("button", { name: "Fell" })).toHaveCount(1)
    }).pipe(Effect.scoped)
  }).pipe(Effect.scoped, Effect.provide(testLayers)),
)

it.effect("counts a volume circuit toward its target, with no rest timer", () =>
  Effect.gen(function* () {
    yield* startSession
    const { play, click } = yield* mountLog({
      workout: { slot: 1, type: "VolumeCircuit", low: "V2", high: "V4" },
      phase: "Capacity",
      baseline: "V6",
    })
    yield* play.expect(HtmlLocator.role("heading", { name: "0/15" })).toExist()
    yield* click("V3")
    yield* click("Sent")
    yield* click("Fell")
    yield* play.expect(HtmlLocator.role("heading", { name: "2/15" })).toExist()
    yield* play.expect(HtmlLocator.role("timer")).toHaveCount(0)
    // The session list stays tucked away until opened.
    const loggedList = HtmlLocator.role("list", { name: "Logged problems" })
    yield* play.expect(loggedList).toHaveCount(0)
    yield* play.expect(HtmlLocator.role("list", { name: "Logged problems", hidden: true })).toHaveText(/V3\s*Project[\s\S]*V3\s*Flash/)
  }).pipe(Effect.scoped, Effect.provide(testLayers)),
)

it.effect("swaps Fell and Sent for the end actions once a volume circuit reaches its target", () =>
  Effect.gen(function* () {
    yield* startSession
    const { play, click } = yield* mountLog({
      workout: { slot: 1, type: "VolumeCircuit", low: "V2", high: "V4" },
      phase: "Capacity",
      baseline: "V6",
    })
    for (let i = 0; i < 14; i++) yield* click(i === 0 ? "Fell" : "Sent")
    yield* play.expect(HtmlLocator.role("heading", { name: "14/15" })).toExist()
    yield* play.expect(HtmlLocator.role("button", { name: "Add a circuit" })).toHaveCount(0)
    yield* play.expect(HtmlLocator.role("button", { name: "Finish session" })).toHaveCount(0)
    yield* click("Sent")
    yield* play.expect(HtmlLocator.role("heading", { name: "15/15" })).toExist()
    yield* play.expect(HtmlLocator.role("status")).toHaveText(/Workout done/)
    yield* play.expect(HtmlLocator.role("region", { name: "Workout" })).toHaveText(/15 problems · 14 sent/)
    yield* play.expect(HtmlLocator.role("button", { name: "Add a circuit" })).toHaveCount(1)
    yield* play.expect(HtmlLocator.role("button", { name: "Finish session" })).toHaveCount(1)
    yield* play.expect(HtmlLocator.role("button", { name: "Sent" })).toHaveCount(0)
    yield* play.expect(HtmlLocator.role("button", { name: "Fell" })).toHaveCount(0)
  }).pipe(Effect.scoped, Effect.provide(testLayers)),
)

it.live("starting a planned 4x4 from Today opens the guided view", () =>
  Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    const now = new Date()
    yield* client.StartTrainingPlan({ climberId, startsOn: dayAt(now.getTime()), baselineGrade: "V6", sessionsPerWeek: 4 })
    const { play } = yield* mountApp(now.toISOString().slice(0, 10))
    const before = play.root.frames().length
    yield* play.click(Locator.inside(HtmlLocator.role("listitem", { name: "Session 1" }), HtmlLocator.role("button", { name: "Start" })))
    yield* play.expect(HtmlLocator.role("heading", { name: "Session" })).toExist()
    yield* play.expect(HtmlLocator.role("heading", { name: "4x4s" })).toExist()
    yield* play.expect(HtmlLocator.role("heading", { name: "Round 1/4" })).toExist()
    yield* play.expect(HtmlLocator.role("listitem", { name: "Problem 1" })).toHaveText(/V3/)
    yield* play.expect(HtmlLocator.role("listitem", { name: "Problem 4" })).toHaveText(/V4/)
    // The Log screen opens before the dashboard lists the new session: the
    // guided view shows from its first frame, never the generic form (#59).
    expect(play.root.frames().slice(before).filter((frame) => frame.includes("Log a problem"))).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(appLayers())),
)

it.live("keeps feedback and sign out in the account menu on every tab", () =>
  Effect.gen(function* () {
    const { play, click, account } = yield* mountApp()
    const avatar = HtmlLocator.role("button", { name: "Account: Sam Climber" })
    yield* play.expect(avatar).toHaveText("S")
    // With no session actions, there's no ⋯ menu.
    yield* play.expect(HtmlLocator.role("button", { name: "More actions" })).toHaveCount(0)
    yield* play.click(avatar)
    const userMenu = HtmlLocator.role("menu")
    yield* play.expect(userMenu).toHaveText(/Sam Climber/)
    yield* play.expect(HtmlLocator.role("menuitem")).toHaveCount(2)
    yield* play.expect(HtmlLocator.role("menuitem", { name: "Sign out" })).toExist()
    // The avatar toggles its menu.
    yield* play.click(avatar)
    yield* play.expect(userMenu).toHaveCount(0)
    yield* account("Send feedback")
    yield* play.expect(HtmlLocator.role("dialog", { name: "Send feedback" })).toExist()
    yield* click("Cancel")
    yield* play.expect(HtmlLocator.role("dialog", { name: "Send feedback" })).toHaveCount(0)
  }).pipe(Effect.scoped, Effect.provide(appLayers())),
)

it.live("logs a different problem from the ⋯ menu in a sheet, then says what it logged", () =>
  Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    const now = new Date()
    yield* client.StartTrainingPlan({ climberId, startsOn: dayAt(now.getTime()), baselineGrade: "V6", sessionsPerWeek: 4 })
    const { play, click, menu } = yield* mountApp(now.toISOString().slice(0, 10))
    yield* play.click(Locator.inside(HtmlLocator.role("listitem", { name: "Session 1" }), HtmlLocator.role("button", { name: "Start" })))
    yield* play.expect(HtmlLocator.role("heading", { name: "Round 1/4" })).toExist()
    // Only the done card offers Finish on the page; the rest is in the menu.
    yield* play.expect(HtmlLocator.role("button", { name: "Finish session" })).toHaveCount(0)
    yield* play.expect(HtmlLocator.role("button", { name: "Log a different problem" })).toHaveCount(0)
    yield* click("More actions")
    for (const name of ["Log a different problem", "Finish session", "Delete session"]) {
      yield* play.expect(HtmlLocator.role("menuitem", { name })).toExist()
    }
    yield* play.click(HtmlLocator.role("menuitem", { name: "Log a different problem" }))
    const sheet = HtmlLocator.role("dialog", { name: "Another problem" })
    yield* play.expect(sheet).toExist()
    yield* play.click(Locator.inside(sheet, HtmlLocator.role("button", { name: "V5" })))
    yield* play.click(Locator.inside(sheet, HtmlLocator.role("button", { name: "More attempts" })))
    yield* play.click(Locator.inside(sheet, HtmlLocator.role("button", { name: "Log V5 sent" })))
    yield* play.expect(sheet).toHaveCount(0)
    yield* play.expect(loggedStatus).toHaveText("Logged V5 · sent")
    // Cancel closes the sheet without logging.
    yield* menu("Log a different problem")
    yield* play.click(Locator.inside(sheet, HtmlLocator.role("button", { name: "Cancel" })))
    yield* play.expect(sheet).toHaveCount(0)
    yield* play.expect(HtmlLocator.role("main")).toHaveText(/1 problem · 1 sent/)
    // The next action clears it.
    yield* click("Sent")
    yield* play.expect(loggedStatus).toHaveCount(0)
  }).pipe(Effect.scoped, Effect.provide(appLayers())),
)

it.live("adds circuits after the planned 4x4: another 4x4, then a volume circuit, and resumes on the last", () =>
  Effect.gen(function* () {
    const client = yield* ClimberApi.Client
    const now = new Date()
    yield* client.StartTrainingPlan({ climberId, startsOn: dayAt(now.getTime()), baselineGrade: "V6", sessionsPerWeek: 4 })
    const today = now.toISOString().slice(0, 10)
    const picker = HtmlLocator.role("dialog", { name: "Add a circuit" })
    const earlier = HtmlLocator.role("list", { name: "Earlier circuits" })
    yield* Effect.gen(function* () {
      const { play, click, menu } = yield* mountApp(today)
      yield* play.click(Locator.inside(HtmlLocator.role("listitem", { name: "Session 1" }), HtmlLocator.role("button", { name: "Start" })))
      yield* play.expect(HtmlLocator.role("heading", { name: "Round 1/4" })).toExist()
      for (let i = 0; i < 16; i++) {
        yield* click("Sent")
        if (i % 4 === 3 && i < 15) yield* click("Skip")
      }
      yield* play.expect(HtmlLocator.role("status")).toHaveText(/Workout done/)
      yield* click("Add a circuit")
      yield* play.expect(picker).toExist()
      // The workout just done comes first, banded as this phase plans it.
      yield* play.expect(Locator.inside(picker, HtmlLocator.role("list", { name: "Circuits" }))).toHaveText(/^\s*Another 4x4s\s*V3–V4/)
      // Cancel adds nothing.
      yield* play.click(Locator.inside(picker, HtmlLocator.role("button", { name: "Cancel" })))
      yield* play.expect(picker).toHaveCount(0)
      yield* play.expect(HtmlLocator.role("status")).toHaveText(/Workout done/)

      yield* click("Add a circuit")
      yield* play.click(Locator.inside(picker, HtmlLocator.role("button", { name: /^Another 4x4s/ })))
      yield* play.expect(picker).toHaveCount(0)
      yield* play.expect(HtmlLocator.role("heading", { name: "Round 1/4" })).toExist()
      yield* play.expect(earlier).toHaveText(/4x4s ✓/)
      yield* click("Sent")
      yield* play.expect(HtmlLocator.role("listitem", { name: "Problem 1" })).toHaveText(/1 lap · sent/)

      // Mid-circuit, the ⋯ menu adds one too.
      yield* menu("Add a circuit")
      yield* play.click(Locator.inside(picker, HtmlLocator.role("button", { name: /^Volume circuit/ })))
      yield* play.expect(HtmlLocator.role("heading", { name: "0/15" })).toExist()
      yield* play.expect(HtmlLocator.role("region", { name: "Workout" })).toHaveText(/Volume circuit[\s\S]*V2–V4/)
      yield* play.expect(earlier).toHaveText(/4x4s ✓\s*4x4s · 1 problem/)
      yield* click("Sent")
      yield* play.expect(HtmlLocator.role("heading", { name: "1/15" })).toExist()
    }).pipe(Effect.scoped)

    const sessionId = (yield* client.ClimberDashboard.get(climberId))!.openSessions[0]!.sessionId
    const detail = yield* client.ClimbSessionDetail.get(sessionId)
    expect(detail?.circuits.map((c) => [c.type, c.low, c.high])).toEqual([["FourByFours", "V3", "V4"], ["VolumeCircuit", "V2", "V4"]])
    expect(detail?.problems.map((p) => p.circuit ?? 0)).toEqual([0, 0, 0, 0, 1, 2])

    // A fresh mount picks up on the last circuit.
    const { play } = yield* mountApp(today)
    yield* play.click(Locator.inside(HtmlLocator.role("listitem", { name: "Session 1" }), HtmlLocator.role("button", { name: "Resume" })))
    yield* play.expect(HtmlLocator.role("heading", { name: "1/15" })).toExist()
  }).pipe(Effect.scoped, Effect.provide(appLayers())),
)
