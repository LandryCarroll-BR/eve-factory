import type { DashboardState } from "@climb/domain/Climber/ClimberDashboard.view"
import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import { PlannedWorkout } from "@climb/domain/ClimbSession/PlannedWorkout"
import { type Grade, gradeIndex, hardest } from "@climb/domain/Grade"
import { type Cycle, dayOf, type Week, WORKOUTS, weekOn } from "@climb/domain/Training/Periodization"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import { Command, Component, Route, Router, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AlertDialog, Avatar, Button, Menu, NavigationLinks, Toaster, ToasterRelay, ToastProvider } from "effect/ui/kit"
import { AuthClient } from "./auth.ts"
import { deleteVideoFiles } from "./Clips.ts"
import { ClimbingUI } from "./Climbing.ts"
import { Feedback } from "./Feedback.ts"
import { describeFailure, phaseBadge, shortDate, shortDay, workoutTitle } from "./format.ts"
import { LogSession, type PlannedSession } from "./LogSession.ts"
import { Plan } from "./Plan.ts"
import { Recap, slotsOf } from "./Recap.ts"
import { Setup } from "./Setup.ts"

type Dashboard = DashboardState

export const AppRoute = Route.union({
  Today: Route.make("/"),
  Plan: Route.make("/plan"),
  Progress: Route.make("/progress"),
  Session: Route.make("/sessions/:id", { params: { id: ClimbSessionId } }),
  NotFound: Route.make("/*"),
})

// History owns the section URL, never a snapshot of Log or its session ID.
export const appRouterOptions = { routes: AppRoute, restore: false } as const

// A session's recap belongs with Progress, where past sessions are listed.
const section = (route: typeof AppRoute.Type) =>
  route._tag === "NotFound" ? "Today" : route._tag === "Session" ? "Progress" : route._tag
const navigate = (tab: Exclude<Tab, "Log">) => Router.push(AppRoute, AppRoute[tab]()).pipe(Command.asNoop)
const openRecap = (id: ClimbSessionId) => Router.push(AppRoute, AppRoute.Session({ params: { id } })).pipe(Command.asNoop)
/** The session whose recap the route shows. */
const recapOf = (route: typeof AppRoute.Type) => (route._tag === "Session" ? route.params.id : null)

export const Tab = Schema.Literals(["Today", "Log", "Plan", "Progress"])
export type Tab = typeof Tab.Type

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ClickedTab: { tab: Tab },
  ClickedStartSession: { plannedWorkout: Schema.NullOr(PlannedWorkout) },
  SucceededStartSession: { sessionId: ClimbSessionId, plannedWorkout: Schema.NullOr(PlannedWorkout) },
  ClickedResume: { sessionId: ClimbSessionId },
  FinishedSession: { sessionId: ClimbSessionId },
  ClickedSession: { sessionId: ClimbSessionId },
  ClickedDone: {},
  SelectedDelete: { sessionId: Schema.NullOr(ClimbSessionId) },
  ConfirmedDelete: { sessionId: ClimbSessionId },
  SucceededDelete: { sessionId: ClimbSessionId },
  ReceivedNotice: { notice: Schema.String },
  FiledFeedback: { number: Schema.Int, url: Schema.String },
  OpenedMenu: {},
  ClosedMenu: {},
  PickedMenuItem: { value: Schema.String },
  OpenedUserMenu: {},
  ClosedUserMenu: {},
  PickedUserMenuItem: { value: Schema.String },
  ClosedLogSheet: {},
  RequestedCircuit: {},
  ClosedCircuitSheet: {},
  RequestedFinish: {},
  ClosedFinish: {},
  ClosedFeedback: {},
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
              return AppMessage.ReceivedNotice({ notice: "Signed out." })
            }),
          ),
          Effect.catch((error) => Effect.succeed(AppMessage.FailedCommand({ reason: error.message }))),
        )
    }),
  )
}

/** A link toast carries its URL as the description. */
const LINK_TOAST = "link"

/**
 * Show a notice as a toast. Every notice shares one id, so a new one replaces
 * the last, as the single status line did before.
 */
export class ShowNotice extends Command.Service<ShowNotice>()("climb/ShowNotice", {
  args: { title: Schema.String, link: Schema.optional(Schema.String) },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const toaster = yield* Toaster
      return ({ title, link }) =>
        toaster.add(
          link === undefined
            ? { id: "notice", title, type: "success" }
            : { id: "notice", title, description: link, type: LINK_TOAST, timeout: 10_000 },
        )
    }),
  )
}

const showNotice = (title: string, link?: string) => ShowNotice.make({ title, link })

/** Delete a deleted session's video files, best effort. */
const DeleteSessionVideos = Command.make(
  "climb/DeleteSessionVideos",
  { args: { sessionId: Schema.String } },
  ({ sessionId }) => deleteVideoFiles(sessionId, null),
)

export const AppProps = Schema.Struct({
  route: AppRoute,
  climberId: ClimberId,
  /** The signed-in account's display name, for the user menu. */
  name: Schema.String,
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
  /**
   * The planned workout of the session this page just started, until the
   * dashboard lists that session, so Log opens on the guided view.
   */
  starting: Schema.NullOr(Schema.Struct({ sessionId: ClimbSessionId, plannedWorkout: PlannedWorkout })),
  confirming: Schema.NullOr(ClimbSessionId),
  /** How many sessions this page has started, for the next session id. */
  started: Schema.Int,
  error: Schema.NullOr(Schema.String),
  menuOpen: Schema.Boolean,
  userMenuOpen: Schema.Boolean,
  /** On Log, the sheet for a problem outside the guided workout. */
  logSheet: Schema.Boolean,
  /** On Log, the sheet that finishes the session. */
  finishing: Schema.Boolean,
  /** On Log, the sheet that adds a circuit to a guided session. */
  circuitSheet: Schema.Boolean,
  feedbackOpen: Schema.Boolean,
})
export type AppModel = typeof AppModel.Type

type H = Html.H<AppMessage>

const PHASE_BLURB = {
  Capacity: "Build volume and the ability to keep climbing when tired.",
  Strength: "Pull hard on near-max problems with full rest.",
  Power: "Explosive, dynamic efforts. Quality over quantity.",
  Deload: "Recover: easy climbing so the next cycle starts fresh.",
} as const

/** Every menu, sheet and dialog shut. */
const closed = { menuOpen: false, userMenuOpen: false, logSheet: false, finishing: false, circuitSheet: false, feedbackOpen: false } as const

const failed = (failure: Parameters<typeof describeFailure>[0]) => AppMessage.FailedCommand({ reason: describeFailure(failure) })

// VIEWS

const deleteSession = (h: H, sessionId: ClimbSessionId) =>
  Button(h, { onPress: AppMessage.SelectedDelete({ sessionId }) }).class("link danger").children("Delete session")

const deleteDialog = (h: H, model: AppModel) =>
  AlertDialog(h, {
    key: "delete",
    props: { open: model.confirming !== null },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => AppMessage.SelectedDelete({ sessionId: null }),
      Settled: () => undefined,
    },
    view: (alert) =>
      h.div.children(
        alert.portal(h.div)?.children(
          alert.backdrop(h.div.class("backdrop")),
          alert.viewport(h.div.class("sheet-viewport center")).children(
            alert.popup(h.div.class("sheet dialog stack")).children(
              alert.title(h.h2).children("Delete this session?"),
              alert.description(h.p.class("muted")).children("It and all its problems go. This can't be undone."),
              h.div.class("row actions").children(
                alert.initialFocus(Button(h, { element: alert.close(h.button) })).children("Cancel"),
                model.confirming !== null &&
                  Button(h, { onPress: AppMessage.ConfirmedDelete({ sessionId: model.confirming }) })
                    .class("danger-fill").children("Confirm delete"),
              ),
            ),
          ),
        ),
      ),
  })

const MENU_LABELS = {
  circuit: "Add a circuit",
  other: "Log a different problem",
  finish: "Finish session",
  delete: "Delete session",
} as const
type MenuValue = keyof typeof MENU_LABELS

/** The open session's actions on Log, or the recap's; none elsewhere, so no ⋯ button. */
const actionsMenu = (h: H, model: AppModel, guided: boolean) => {
  const onLog = model.tab === "Log" && model.session !== null
  const onRecap = model.tab !== "Log" && recapOf(model.route) !== null
  const session: ReadonlyArray<MenuValue> = onLog
    ? [...(guided ? ["circuit" as const, "other" as const] : []), "finish", "delete"]
    : onRecap ? ["delete"] : []
  if (session.length === 0) return null
  return Menu(h, {
    key: "actions",
    props: {
      open: model.menuOpen,
      items: session.map((value) => ({ value, label: MENU_LABELS[value] })),
      align: "end",
    },
    onEmit: {
      RequestedOpen: () => AppMessage.OpenedMenu(),
      RequestedClose: () => AppMessage.ClosedMenu(),
      Picked: ({ value }) => AppMessage.PickedMenuItem({ value }),
      Highlighted: () => undefined,
      RequestedQuery: () => undefined,
      Settled: () => undefined,
    },
    view: (menu) => {
      const item = (value: MenuValue) =>
        menu.item({ element: h.div.class("menu-item", value === "delete" && "danger"), value }).children(MENU_LABELS[value])
      return h.div.children(
        menu.trigger({ element: h.button.class("icon-btn").attr("aria-label", "More actions") }).children("⋯"),
        menu.positioner(h.div.class("menu-positioner")).children(
          menu.popup(h.div.class("menu")).children(
            ...session.map(item),
          ),
        ),
      )
    },
  })
}

const USER_MENU_LABELS = { feedback: "Send feedback", signout: "Sign out" } as const
type UserMenuValue = keyof typeof USER_MENU_LABELS

/** The account's initial in a round avatar; picking it opens feedback and sign out. */
const userMenu = (h: H, model: AppModel, name: string) => {
  const values = Object.keys(USER_MENU_LABELS) as ReadonlyArray<UserMenuValue>
  const initial = name.trim().charAt(0).toUpperCase() || "?"
  return Menu(h, {
    key: "user",
    props: {
      open: model.userMenuOpen,
      items: values.map((value) => ({ value, label: USER_MENU_LABELS[value] })),
      align: "end",
    },
    onEmit: {
      RequestedOpen: () => AppMessage.OpenedUserMenu(),
      RequestedClose: () => AppMessage.ClosedUserMenu(),
      Picked: ({ value }) => AppMessage.PickedUserMenuItem({ value }),
      Highlighted: () => undefined,
      RequestedQuery: () => undefined,
      Settled: () => undefined,
    },
    view: (menu) =>
      h.div.class("user-menu").children(
        menu.trigger({ element: h.button.class("avatar-btn").attr("aria-label", `Account: ${name}`) }).children(
          Avatar(h, {
            props: {},
            view: (avatar) =>
              avatar.root(h.span.class("avatar").attr("aria-hidden", "true")).children(
                avatar.fallback(h.span)?.children(initial),
              ),
          }),
        ),
        menu.positioner(h.div.class("menu-positioner")).children(
          menu.popup(h.div.class("menu")).children(
            h.div.class("menu-label").children(name),
            menu.separator(h.div.class("menu-separator")),
            ...values.map((value) =>
              menu.item({ element: h.div.class("menu-item"), value }).children(USER_MENU_LABELS[value]),
            ),
          ),
        ),
      ),
  })
}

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
            h.div.class("row actions").children(
              deleteSession(h, s.sessionId),
              Button(h, { onPress: AppMessage.ClickedResume({ sessionId: s.sessionId }) }).class("primary").children("Resume"),
            ),
          ),
        ),
      ),
    plan === null || plan.status === "Stopped"
      ? null
      : week === undefined
        ? h.div.class("card").children(
            h.p(`Your ${plan.current.settings._tag} plan starts ${shortDay(plan.current.startsOn)}.`),
          )
        : weekCard(h, dashboard, plan.current, week),
    Button(h, { onPress: AppMessage.ClickedStartSession({ plannedWorkout: null }) })
      .class("wide", !week && open.length === 0 && "primary").children("Start an unplanned session"),
    lastSession(h, dashboard),
  )
}

const weekCard = (h: H, dashboard: Dashboard, cycle: Cycle, week: Week) => {
  const { done, open } = slotsOf(dashboard, cycle, week)
  const total = week.workouts.length
  const finished = week.workouts.filter((w) => done.has(w.slot)).length
  return h.div.class("card stack").attr("aria-label", "This week").children(
    h.div.class("banner stack").children(
      h.div.class("row").children(
        h.h2(`Week ${week.week} of ${cycle.weeks.length}`),
        phaseBadge(h, week.phase),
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
                }).children(h.span.class("icon Play").attr("aria-hidden", "true"), "Start"),
        )
      }),
    ),
  )
}

const lastSession = (h: H, dashboard: Dashboard) => {
  const last = dashboard.recent[0]
  if (last === undefined) return null
  return h.div.class("card stack").children(
    h.div.class("row spread").children(
      h.h3("Last session"),
      Button(h, { onPress: AppMessage.ClickedSession({ sessionId: last.sessionId }) }).class("link").children("See recap"),
    ),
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
            Button(h, { onPress: AppMessage.ClickedSession({ sessionId: s.sessionId }) }).class("session-link").children(
              h.span(new Date(s.finishedAt).toLocaleString()),
              h.span.class("muted").children(
                `${s.summary.sends}/${s.summary.problems} sent · ${s.summary.hardestSend ?? "—"} · RPE ${s.rpe}`,
              ),
            ),
            h.div.class("row actions").children(
              deleteSession(h, s.sessionId),
              Button(h, { onPress: AppMessage.ClickedSession({ sessionId: s.sessionId }) }).class("view-session").children(
                "View session",
                h.span.class("icon Chevron").attr("aria-hidden", "true"),
              ),
            ),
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
    starting: null,
    confirming: null,
    started: 0,
    error: null,
    ...closed,
  }),
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  update: {
    ChangedRoute: ($, { route }) => {
      const tab = section(route)
      return $.evolve({ route, tab, confirming: null, ...closed, error: null })
    },
    ClickedTab: ($, { tab }) => {
      if (tab === "Log" && $.model.session === null) return $.model
      if (tab !== "Log" && tab !== $.model.route._tag) return $.run(navigate(tab))
      // Log overlays the current section, so leaving it may not change the URL.
      return $.evolve({ tab, confirming: null, ...closed, error: null })
    },
    SelectedDelete: ($, { sessionId }) => $.evolve({ confirming: sessionId, error: null }),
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
      const exitRecap = !exitLog && recapOf($.model.route) === sessionId
      const next = $.evolve({
        session: active ? null : $.model.session,
        starting: active ? null : $.model.starting,
        tab: exitLog ? "Today" : $.model.tab,
        error: null,
      }).run(showNotice("Session deleted.")).run(DeleteSessionVideos.make({ sessionId }).pipe(Command.asNoop))
      return exitLog ? next.run(navigate("Today")) : exitRecap ? next.run(navigate("Progress")) : next
    },
    ClickedStartSession: ($, { plannedWorkout }) => {
      const sessionId = ClimbSessionId.make(`${$.props.seed}:${$.model.started}`)
      return $.evolve({ started: $.model.started + 1, error: null }).run(
        ClimbingUI.StartClimbSession.make({
          input: { sessionId, climberId: $.props.climberId, plannedWorkout },
        }).pipe(
          Command.match({
            onSuccess: () => AppMessage.SucceededStartSession({ sessionId, plannedWorkout }),
            onFailure: failed,
          }),
        ),
      )
    },
    SucceededStartSession: ($, { sessionId, plannedWorkout }) =>
      $.evolve({
        session: sessionId,
        starting: plannedWorkout === null ? null : { sessionId, plannedWorkout },
        tab: "Log",
        confirming: null,
        ...closed,
        error: null,
      }),
    ClickedResume: ($, { sessionId }) =>
      $.evolve({ session: sessionId, starting: null, tab: "Log", confirming: null, ...closed, error: null }),
    // The recap is the end of a session, like the end of a run.
    FinishedSession: ($, { sessionId }) =>
      $.evolve({ session: null, starting: null, tab: "Progress", confirming: null, ...closed, error: null })
        .run(openRecap(sessionId)),
    ClickedSession: ($, { sessionId }) => $.evolve({ error: null }).run(openRecap(sessionId)),
    ClickedDone: ($) => $.evolve({ error: null }).run(navigate("Today")),
    ReceivedNotice: ($, { notice }) => $.evolve({ error: null }).run(showNotice(notice)),
    FiledFeedback: ($, { number, url }) => $.run(showNotice(`Thanks. Filed as #${number}.`, url)),
    OpenedMenu: ($) => $.evolve({ menuOpen: true }),
    ClosedMenu: ($) => $.evolve({ menuOpen: false }),
    PickedMenuItem: ($, { value }) => {
      const next = $.evolve({ menuOpen: false, error: null })
      switch (value as MenuValue) {
        case "circuit":
          return next.evolve({ circuitSheet: true })
        case "other":
          return next.evolve({ logSheet: true })
        case "finish":
          return next.evolve({ finishing: true })
        case "delete":
          return next.evolve({ confirming: $.model.tab === "Log" ? $.model.session : recapOf($.model.route) })
        default:
          return next
      }
    },
    OpenedUserMenu: ($) => $.evolve({ userMenuOpen: true }),
    ClosedUserMenu: ($) => $.evolve({ userMenuOpen: false }),
    PickedUserMenuItem: ($, { value }) => {
      const next = $.evolve({ userMenuOpen: false, error: null })
      switch (value as UserMenuValue) {
        case "feedback":
          return next.evolve({ feedbackOpen: true })
        case "signout":
          return next.run(SendSignOut.make({}))
        default:
          return next
      }
    },
    ClosedLogSheet: ($) => $.evolve({ logSheet: false }),
    RequestedCircuit: ($) => $.evolve({ circuitSheet: true, error: null }),
    ClosedCircuitSheet: ($) => $.evolve({ circuitSheet: false }),
    RequestedFinish: ($) => $.evolve({ finishing: true, error: null }),
    ClosedFinish: ($) => $.evolve({ finishing: false }),
    ClosedFeedback: ($) => $.evolve({ feedbackOpen: false }),
    FailedCommand: ($, { reason }) => $.evolve({ error: reason }),
  },
  view: (h, model) => {
    const dashboardNow = Option.getOrNull(Option.flatMap(AsyncResult.value(h.queries.dashboard), (s) => s.state))
    const guided = model.session !== null && dashboardNow !== null && plannedSession(dashboardNow, model.session, model.starting) !== null
    const tabs = (["Today", "Log", "Plan", "Progress"] as const).filter((tab) => tab !== "Log" || model.session !== null)
    const content = AsyncResult.match(h.queries.dashboard, {
      onInitial: () => h.p.class("muted").children("Loading…"),
      onFailure: () => h.p.attr("role", "alert").children("Couldn't load your data. Reload to try again."),
      onSuccess: ({ value }) => {
        const dashboard = Option.getOrNull(value.state)
        // No plan yet, or a stopped one: offer Setup, starting from the stopped plan's settings.
        if (dashboard === null || dashboard.plan === null || dashboard.plan.status === "Stopped") {
          if (model.tab === "Log" && model.session !== null) return logView(h, model, h.props.seed, null)
          if (model.tab === "Progress" && recapOf(model.route) !== null) return recapView(h, model, dashboard)
          if (dashboard && model.tab === "Progress") return progressView(h, dashboard, model)
          if (dashboard && model.tab === "Today" && dashboard.openSessions.length > 0) {
            return todayView(h, dashboard, h.props.today, model)
          }
          return h.div.class("stack").children(
            Setup(h, {
              props: { climberId: h.props.climberId, today: h.props.today, last: dashboard?.plan?.current.settings ?? null },
            }),
            Button(h, { onPress: AppMessage.ClickedStartSession({ plannedWorkout: null }) })
              .class("wide").children("Just log a session"),
          )
        }
        switch (model.tab) {
          case "Today":
            return todayView(h, dashboard, h.props.today, model)
          case "Log":
            return logView(h, model, h.props.seed, model.session === null ? null : plannedSession(dashboard, model.session, model.starting))
          case "Plan":
            return Plan(h, {
              key: `${dashboard.plan.current.number}`,
              props: { climberId: h.props.climberId, today: h.props.today, plan: dashboard.plan },
              onEmit: { Changed: ({ notice }) => AppMessage.ReceivedNotice({ notice }) },
            })
          case "Progress":
            return recapView(h, model, dashboard) ?? progressView(h, dashboard, model)
        }
      },
    })
    return ToastProvider(h, {
      props: { limit: 3 },
      view: (toasts) =>
        h.div.children(
          h.div.class("topbar").children(
            h.div.class("brand").children("Ascent"),
            tabBar(h, model, tabs),
            userMenu(h, model, h.props.name),
          ),
          h.header.class("header").children(
            h.h1(model.tab === "Log" ? "Session" : recapOf(model.route) !== null ? "Session recap" : model.tab),
            h.div.class("header-end").children(
              h.span.class("muted").children(shortDate(h.props.today)),
              actionsMenu(h, model, guided),
            ),
          ),
          h.main.class("stack").children(
            model.error !== null && h.p.attr("role", "alert").children(model.error),
            content,
            Feedback(h, {
              key: model.tab,
              props: { tab: model.tab, open: model.feedbackOpen },
              onEmit: {
                Closed: () => AppMessage.ClosedFeedback(),
                Filed: ({ number, url }) => AppMessage.FiledFeedback({ number, url }),
              },
            }),
            deleteDialog(h, model),
          ),
          ToasterRelay(h, {}),
          toasts.viewport(h.div.class("toasts")).children(
            ...toasts.toasts.map((toast) =>
              toasts.root({ element: h.div.class("toast"), toast }).children(
                toasts.content({ element: h.div.class("toast-content"), toast }).children(
                  toasts.title({ element: h.p.class("toast-title"), toast }).children(toast.title),
                  toast.type === LINK_TOAST && toast.description !== undefined &&
                    toasts.description({ element: h.a.attr("href", toast.description).attr("target", "_blank").attr("rel", "noopener"), toast })
                      .children("View issue"),
                ),
                // Drawn by CSS, so the toast's text is only its message.
                toasts.close({ element: h.button.class("toast-close").attr("aria-label", "Dismiss"), toast }),
              ),
            ),
          ),
        ),
    })
  },
}).pipe(
  Component.provide(Layer.mergeAll(SendSignOut.layer, ShowNotice.layer).pipe(Layer.provideMerge(Toaster.layer))),
)

/**
 * The sections as links, so each has its URL. A press goes through
 * `ClickedTab`, which the router then skips: Log has no route of its own and
 * overlays the section under it, so it links to the current URL.
 */
const tabBar = (h: H, model: AppModel, tabs: ReadonlyArray<Tab>) =>
  NavigationLinks(h, {
    view: (nav) =>
      nav.root(h.nav.class("tabs").attr("aria-label", "Sections")).children(
        nav.list(h.ul.class("tab-list")).children(
          ...tabs.map((tab) =>
            nav.item(h.li.key(tab)).children(
              nav.link({
                element: h.a
                  .attr("href", tab === "Log" ? AppRoute.print(model.route) : AppRoute[tab].href())
                  .on("click", AppMessage.ClickedTab({ tab }), { preventDefault: true }),
                active: model.tab === tab,
              }).children(h.span.class("icon", tab).attr("aria-hidden", "true"), tab),
            ),
          ),
        ),
      ),
  })

/**
 * The planned workout an open session carries out, if it is in the running
 * cycle. A session this page just started may not be on the dashboard yet:
 * `starting` stands in for it until it is.
 */
const plannedSession = (
  dashboard: Dashboard,
  sessionId: ClimbSessionId,
  starting: AppModel["starting"],
): PlannedSession | null => {
  const open = dashboard.openSessions.find((s) => s.sessionId === sessionId)
  const planned = open !== undefined
    ? open.plannedWorkout
    : starting?.sessionId === sessionId
    ? starting.plannedWorkout
    : null
  const cycle = dashboard.plan?.current
  if (planned == null || cycle === undefined || cycle.number !== planned.cycle) return null
  const week = cycle.weeks.find((w) => w.week === planned.week)
  const workout = week?.workouts.find((w) => w.slot === planned.slot)
  return week === undefined || workout === undefined
    ? null
    : { workout, phase: week.phase, baseline: cycle.settings.baselineGrade }
}

const logView = (h: H, model: AppModel, seed: string, planned: PlannedSession | null) =>
  model.session === null ? h.p.class("muted").children("No session open.") : logSession(h, model, model.session, seed, planned)

const logSession = (h: H, model: AppModel, sessionId: ClimbSessionId, seed: string, planned: PlannedSession | null) =>
  LogSession(h, {
    key: sessionId,
    props: {
      sessionId,
      seed: `${seed}:${sessionId}`,
      planned,
      sheet: model.logSheet,
      finishing: model.finishing,
      circuitSheet: model.circuitSheet,
    },
    onEmit: {
      Finished: () => AppMessage.FinishedSession({ sessionId }),
      ClosedSheet: () => AppMessage.ClosedLogSheet(),
      RequestedFinish: () => AppMessage.RequestedFinish(),
      ClosedFinish: () => AppMessage.ClosedFinish(),
      RequestedCircuit: () => AppMessage.RequestedCircuit(),
      ClosedCircuitSheet: () => AppMessage.ClosedCircuitSheet(),
    },
  })

/** The recap of the session the route names, or `null` on any other route. */
const recapView = (h: H, model: AppModel, dashboard: Dashboard | null) => {
  const sessionId = recapOf(model.route)
  return sessionId === null
    ? null
    : Recap(h, {
        key: sessionId,
        props: { sessionId, dashboard },
        onEmit: {
          Done: () => AppMessage.ClickedDone(),
          Resume: ({ sessionId }) => AppMessage.ClickedResume({ sessionId }),
        },
      })
}
