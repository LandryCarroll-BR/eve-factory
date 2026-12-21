import type { DashboardState } from "@climb/domain/Climber/ClimberDashboard.view"
import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import { PlannedWorkout } from "@climb/domain/ClimbSession/PlannedWorkout"
import { type Grade, gradeIndex, hardest } from "@climb/domain/Grade"
import { type Cycle, dayOf, type Week, WORKOUTS, weekOn } from "@climb/domain/Training/Periodization"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import { Command, Component, Route, Router, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import { AuthClient } from "./auth.ts"
import { ClimbingUI } from "./Climbing.ts"
import { Feedback } from "./Feedback.ts"
import { describeFailure, phaseClass, shortDate, shortDay, workoutTitle } from "./format.ts"
import { LogSession } from "./LogSession.ts"
import { Plan } from "./Plan.ts"
import { Setup } from "./Setup.ts"

type Dashboard = DashboardState

export const AppRoute = Route.union({
  Today: Route.make("/"),
  Plan: Route.make("/plan"),
  Progress: Route.make("/progress"),
  NotFound: Route.make("/*"),
})

// History owns the section URL, never a snapshot of Log or its session ID.
export const appRouterOptions = { routes: AppRoute, restore: false } as const

const section = (route: typeof AppRoute.Type) => route._tag === "NotFound" ? "Today" : route._tag
const navigate = (tab: Exclude<Tab, "Log">) => Router.push(AppRoute, AppRoute[tab]()).pipe(Command.asNoop)

export const Tab = Schema.Literals(["Today", "Log", "Plan", "Progress"])
export type Tab = typeof Tab.Type

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ClickedTab: { tab: Tab },
  ClickedStartSession: { plannedWorkout: Schema.NullOr(PlannedWorkout) },
  SucceededStartSession: { sessionId: ClimbSessionId },
  ClickedResume: { sessionId: ClimbSessionId },
  FinishedSession: {},
  SelectedDelete: { sessionId: Schema.NullOr(ClimbSessionId) },
  ConfirmedDelete: { sessionId: ClimbSessionId },
  SucceededDelete: { sessionId: ClimbSessionId },
  SucceededPlanChange: { notice: Schema.String },
  ClickedSignOut: {},
  FailedCommand: { reason: Schema.String },
})
export type AppMessage = typeof AppMessage.Type

/** End the Better Auth session, then reload, which shows sign-in. */
export class SendSignOut extends Command.Service<SendSignOut>()("climb/SendSignOut", {
  args: {},
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const auth = yield* AuthClient
      return () =>
        auth.signOut.pipe(
          Effect.flatMap(() =>
            Effect.sync(() => {
              location.reload()
              return AppMessage.SucceededPlanChange({ notice: "Signed out." })
            }),
          ),
          Effect.catch((error) => Effect.succeed(AppMessage.FailedCommand({ reason: error.message }))),
        )
    }),
  )
}

export const AppProps = Schema.Struct({
  route: AppRoute,
  climberId: ClimberId,
  /** Names this page load's new sessions and problems, so ids are unique across reloads. */
  seed: Schema.String,
  /** Today's date in the climber's time zone, `YYYY-MM-DD`. */
  today: Schema.String,
})
export type AppProps = typeof AppProps.Type

export const AppModel = Schema.Struct({
  route: AppRoute,
  tab: Tab,
  /** The session open on the Log tab. */
  session: Schema.NullOr(ClimbSessionId),
  confirming: Schema.NullOr(ClimbSessionId),
  /** How many sessions this page has started, for the next session id. */
  started: Schema.Int,
  notice: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
})
export type AppModel = typeof AppModel.Type

type H = Html.H<AppMessage>

const PHASE_BLURB = {
  Capacity: "Build volume and the ability to keep climbing when tired.",
  Strength: "Pull hard on near-max problems with full rest.",
  Power: "Explosive, dynamic efforts. Quality over quantity.",
  Deload: "Recover: easy climbing so the next cycle starts fresh.",
} as const

const failed = (failure: Parameters<typeof describeFailure>[0]) => AppMessage.FailedCommand({ reason: describeFailure(failure) })

// VIEWS

const deleteSession = (h: H, model: AppModel, sessionId: ClimbSessionId) =>
  model.confirming === sessionId
    ? h.div.class("stack").children(
        h.p("Delete this session and all its problems? This can't be undone."),
        h.div.class("row").children(
          Button(h, { onPress: AppMessage.SelectedDelete({ sessionId: null }) }).children("Cancel"),
          Button(h, { onPress: AppMessage.ConfirmedDelete({ sessionId }) }).class("danger").children("Confirm delete"),
        ),
      )
    : Button(h, { onPress: AppMessage.SelectedDelete({ sessionId }) }).class("link danger").children("Delete session")

const todayView = (h: H, dashboard: Dashboard, today: string, model: AppModel) => {
  const plan = dashboard.plan
  const week = plan?.status === "Active" ? weekOn(plan.current, dayOf(today)) : undefined
  const open = dashboard.openSessions
  return h.div.class("stack").children(
    open.length > 0 &&
      h.div.class("card stack").children(
        h.h2("Session in progress"),
        ...open.map((s) =>
          h.div.key(s.sessionId).class("row spread").children(
            h.span(`Started ${new Date(s.startedAt).toLocaleString()}`),
            Button(h, { onPress: AppMessage.ClickedResume({ sessionId: s.sessionId }) }).class("primary").children("Resume"),
            deleteSession(h, model, s.sessionId),
          ),
        ),
      ),
    plan === null
      ? null
      : plan.status === "Stopped"
        ? h.div.class("card").children(h.p.class("muted").children("Your training plan is stopped."))
        : week === undefined
          ? h.div.class("card").children(
              h.p(`Cycle ${plan.current.number} starts ${shortDay(plan.current.startsOn)}.`),
            )
          : weekCard(h, dashboard, plan.current, week),
    Button(h, { onPress: AppMessage.ClickedStartSession({ plannedWorkout: null }) })
      .class("wide", !week && open.length === 0 && "primary").children("Start an unplanned session"),
    lastSession(h, dashboard),
  )
}

/** This week's planned slots: which are done, and which have a session open. */
const slotsOf = (dashboard: Dashboard, cycle: Cycle, week: Week) => {
  const inWeek = (p: PlannedWorkout | null): p is PlannedWorkout =>
    p !== null && p.cycle === cycle.number && p.week === week.week
  const done = new Set(
    [...dashboard.recent, ...dashboard.older].map((s) => s.plannedWorkout).filter(inWeek).map((p) => p.slot),
  )
  const open = new Map<number, ClimbSessionId>()
  for (const s of dashboard.openSessions) {
    if (inWeek(s.plannedWorkout)) open.set(s.plannedWorkout.slot, s.sessionId)
  }
  return { done, open }
}

const weekCard = (h: H, dashboard: Dashboard, cycle: Cycle, week: Week) => {
  const { done, open } = slotsOf(dashboard, cycle, week)
  const total = week.workouts.length
  const finished = week.workouts.filter((w) => done.has(w.slot)).length
  return h.div.class("card stack").attr("aria-label", "This week").children(
    h.div.class("banner stack").children(
      h.div.class("row").children(
        h.h2(`Week ${week.week} of ${cycle.weeks.length}`),
        h.span.class(`badge ${phaseClass(week.phase)}`).children(week.phase),
      ),
      h.p.class("muted").children(PHASE_BLURB[week.phase]),
    ),
    h.p.class("muted week-progress").children(`${finished} of ${total} sessions done`),
    h.ul.class("list workouts").children(
      ...week.workouts.map((workout) => {
        const isDone = done.has(workout.slot)
        const openId = open.get(workout.slot)
        return h.li.key(String(workout.slot)).class(isDone && "done").attr("aria-label", `Session ${workout.slot + 1}`).children(
          h.div.class("stack").style({ gap: "2px" }).children(
            h.span.class("session-no").children(`Session ${workout.slot + 1}`),
            h.div.class("row workout-title").children(
              h.strong(workoutTitle(workout.type)),
              workout.maintains !== undefined &&
                h.span.class("tag keep").attr("title", `Keeps ${workout.maintains.toLowerCase()} up while the block trains its focus`).children(`keep · ${workout.maintains.toLowerCase()}`),
            ),
            h.span.class("muted").children(
              workout.low === workout.high ? workout.low : `${workout.low}–${workout.high}`,
              ` · ${WORKOUTS[workout.type].description}`,
            ),
          ),
          isDone
            ? h.span.class("tag done").children("Done ✓")
            : openId !== undefined
              ? Button(h, { onPress: AppMessage.ClickedResume({ sessionId: openId }) }).class("primary").children("Resume")
              : Button(h, {
                  onPress: AppMessage.ClickedStartSession({
                    plannedWorkout: { cycle: cycle.number, week: week.week, slot: workout.slot },
                  }),
                }).class("primary").children("Start"),
        )
      }),
    ),
  )
}

const lastSession = (h: H, dashboard: Dashboard) => {
  const last = dashboard.recent[0]
  if (last === undefined) return null
  return h.div.class("card stack").children(
    h.h3("Last session"),
    h.div.class("stats").children(
      h.div(h.strong(String(last.summary.sends)), h.span.class("muted").children("sends")),
      h.div(h.strong(String(last.summary.flashes)), h.span.class("muted").children("flashes")),
      h.div(h.strong(last.summary.hardestSend ?? "—"), h.span.class("muted").children("hardest")),
    ),
    h.p.class("muted").children(`${new Date(last.finishedAt).toLocaleDateString()} · RPE ${last.rpe}`),
  )
}

const progressView = (h: H, dashboard: Dashboard, model: AppModel) => {
  const weeks = dashboard.weeks.slice(-12)
  if (weeks.length === 0) {
    return h.div.class("card empty stack").children(
      h.span.class("icon Progress").attr("aria-hidden", "true"),
      h.h2("No sessions yet"),
      h.p.class("muted").children("Finish a session to see your progress."),
    )
  }
  const top = Math.max(1, ...weeks.map((w) => (w.hardestSend === null ? 0 : gradeIndex(w.hardestSend))))
  const sendsTop = Math.max(1, ...weeks.map((w) => w.sends))
  const totals = dashboard.weeks.reduce(
    (t, w) => ({
      sessions: t.sessions + w.sessions,
      sends: t.sends + w.sends,
      flashes: t.flashes + w.flashes,
      hardestSend: hardest(t.hardestSend, w.hardestSend),
    }),
    { sessions: 0, sends: 0, flashes: 0, hardestSend: null as Grade | null },
  )
  const bars = (label: string, value: (w: (typeof weeks)[number]) => number, text: (w: (typeof weeks)[number]) => string, max: number) =>
    h.div.class("card stack").children(
      h.h2(label),
      h.div.class("bars").attr("role", "img").attr("aria-label", `${label} per week`).children(
        ...weeks.map((w) =>
          h.div
            .key(w.weekOf)
            .class("bar")
            .attr("title", `Week of ${shortDate(w.weekOf)}: ${text(w)}`)
            .style({ height: `${Math.round((value(w) / max) * 100)}%` })
            .children(h.span(text(w))),
        ),
      ),
      h.div.class("row spread muted").style({ fontSize: "0.75rem" }).children(
        h.span(shortDate(weeks[0]!.weekOf)),
        h.span(shortDate(weeks[weeks.length - 1]!.weekOf)),
      ),
    )
  return h.div.class("stack").children(
    h.div.class("card stats totals").children(
      h.div(h.strong(String(totals.sessions)), h.span.class("muted").children("sessions")),
      h.div(h.strong(String(totals.sends)), h.span.class("muted").children("sends")),
      h.div(h.strong(String(totals.flashes)), h.span.class("muted").children("flashes")),
      h.div(h.strong(totals.hardestSend ?? "—"), h.span.class("muted").children("hardest")),
    ),
    bars("Hardest send", (w) => (w.hardestSend === null ? 0 : gradeIndex(w.hardestSend)), (w) => w.hardestSend ?? "—", top),
    bars("Sends", (w) => w.sends, (w) => String(w.sends), sendsTop),
    h.div.class("card stack").children(
      h.h2("Recent sessions"),
      h.ul.class("list").children(
        ...dashboard.recent.map((s) =>
          h.li.key(s.sessionId).class("row").children(
            h.span(new Date(s.finishedAt).toLocaleString()),
            h.span.class("muted").children(
              `${s.summary.sends}/${s.summary.problems} sent · ${s.summary.hardestSend ?? "—"} · RPE ${s.rpe}`,
            ),
            deleteSession(h, model, s.sessionId),
          ),
        ),
      ),
    ),
  )
}

// COMPONENT

/** The app: today's plan, logging a session, the cycle, and progress, all from the live dashboard. */
export const App = Html.component({
  name: "App",
  props: AppProps,
  model: AppModel,
  message: AppMessage,
  queries: {
    dashboard: { query: ClimbingUI.ClimberDashboard, args: ({ props }) => ({ key: props.climberId }) },
  },
}).make({
  init: ({ props }) => ({
    route: props.route,
    tab: section(props.route),
    session: null,
    confirming: null,
    started: 0,
    notice: null,
    error: null,
  }),
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  update: {
    ChangedRoute: ($, { route }) => {
      const tab = section(route)
      // Finish and delete already selected their destination with a notice.
      return $.evolve({ route, tab, confirming: null, error: null, notice: tab === $.model.tab ? $.model.notice : null })
    },
    ClickedTab: ($, { tab }) => {
      if (tab === "Log" && $.model.session === null) return $.model
      if (tab !== "Log" && tab !== $.model.route._tag) return $.run(navigate(tab))
      // Log overlays the current section, so leaving it may not change the URL.
      return $.evolve({ tab, confirming: null, notice: null, error: null })
    },
    SelectedDelete: ($, { sessionId }) => $.evolve({ confirming: sessionId, notice: null, error: null }),
    ConfirmedDelete: ($, { sessionId }) =>
      $.evolve({ confirming: null }).run(
        ClimbingUI.DeleteClimbSession.make({ input: { sessionId } }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededDelete({ sessionId }),
            onFailure: failed,
          }),
        ),
      ),
    SucceededDelete: ($, { sessionId }) => {
      const active = $.model.session === sessionId
      const exitLog = active && $.model.tab === "Log"
      const next = $.evolve({
        session: active ? null : $.model.session,
        tab: exitLog ? "Today" : $.model.tab,
        notice: "Session deleted.",
        error: null,
      })
      return exitLog ? next.run(navigate("Today")) : next
    },
    ClickedStartSession: ($, { plannedWorkout }) => {
      const sessionId = ClimbSessionId.make(`${$.props.seed}:${$.model.started}`)
      return $.evolve({ started: $.model.started + 1, error: null }).run(
        ClimbingUI.StartClimbSession.make({
          input: { sessionId, climberId: $.props.climberId, plannedWorkout },
        }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededStartSession({ sessionId }),
            onFailure: failed,
          }),
        ),
      )
    },
    SucceededStartSession: ($, { sessionId }) =>
      $.evolve({ session: sessionId, tab: "Log", confirming: null, notice: null, error: null }),
    ClickedResume: ($, { sessionId }) =>
      $.evolve({ session: sessionId, tab: "Log", confirming: null, notice: null, error: null }),
    FinishedSession: ($) =>
      $.evolve({ session: null, tab: "Progress", confirming: null, notice: "Session saved.", error: null })
        .run(navigate("Progress")),
    SucceededPlanChange: ($, { notice }) => $.evolve({ notice, error: null }),
    ClickedSignOut: ($) => $.run(SendSignOut.make({})),
    FailedCommand: ($, { reason }) => $.evolve({ error: reason }),
  },
  view: (h, model) => {
    const tabs = (["Today", "Log", "Plan", "Progress"] as const).filter((tab) => tab !== "Log" || model.session !== null)
    const content = AsyncResult.match(h.queries.dashboard, {
      onInitial: () => h.p.class("muted").children("Loading…"),
      onFailure: () => h.p.attr("role", "alert").children("Couldn't load your data. Reload to try again."),
      onSuccess: ({ value }) => {
        const dashboard = Option.getOrNull(value.state)
        if (dashboard === null || dashboard.plan === null) {
          if (model.tab === "Log" && model.session !== null) return logView(h, model, h.props.seed)
          if (dashboard && model.tab === "Progress") return progressView(h, dashboard, model)
          if (dashboard && model.tab === "Today" && dashboard.openSessions.length > 0) {
            return todayView(h, dashboard, h.props.today, model)
          }
          return h.div.class("stack").children(
            Setup(h, { props: { climberId: h.props.climberId, today: h.props.today } }),
            Button(h, { onPress: AppMessage.ClickedStartSession({ plannedWorkout: null }) })
              .class("wide").children("Just log a session"),
          )
        }
        switch (model.tab) {
          case "Today":
            return todayView(h, dashboard, h.props.today, model)
          case "Log":
            return logView(h, model, h.props.seed)
          case "Plan":
            return Plan(h, {
              key: `${dashboard.plan.current.number}`,
              props: { climberId: h.props.climberId, today: h.props.today, plan: dashboard.plan },
              onEmit: { Changed: ({ notice }) => AppMessage.SucceededPlanChange({ notice }) },
            })
          case "Progress":
            return progressView(h, dashboard, model)
        }
      },
    })
    return h.div.children(
      h.div.class("topbar").children(
        h.div.class("brand").children("Climb Log"),
        h.nav.class("tabs").attr("aria-label", "Sections").children(
          ...tabs.map((tab) =>
            Button(h, { onPress: AppMessage.ClickedTab({ tab }) })
              .key(tab)
              .attr("aria-current", model.tab === tab ? "page" : "false")
              .children(h.span.class("icon", tab).attr("aria-hidden", "true"), tab),
          ),
        ),
      ),
      h.header.class("header").children(
        h.h1(model.tab === "Log" ? "Session" : model.tab),
        h.span.class("muted").children(shortDate(h.props.today)),
      ),
      h.main.class("stack").children(
        model.notice !== null && h.p.attr("role", "status").children(model.notice),
        model.error !== null && h.p.attr("role", "alert").children(model.error),
        content,
        model.tab === "Log" && model.session !== null && deleteSession(h, model, model.session),
        Feedback(h, { key: model.tab, props: { tab: model.tab } }),
        Button(h, { onPress: AppMessage.ClickedSignOut(), props: { disabled: h.isRunning(SendSignOut) } })
          .class("link")
          .children("Sign out"),
      ),
    )
  },
}).pipe(Component.provide(SendSignOut.layer))

const logView = (h: H, model: AppModel, seed: string) =>
  model.session === null
    ? h.p.class("muted").children("No session open.")
    : LogSession(h, {
        key: model.session,
        props: { sessionId: model.session, seed: `${seed}:${model.session}` },
        onEmit: { Finished: () => AppMessage.FinishedSession() },
      })
