import { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import { ProblemId } from "@climb/domain/ClimbSession/Problem"
import { expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import { apiAs, postJson, served, signUp } from "./Served.ts"

const sessionId = ClimbSessionId.make("s-1")

it.live("a new account logs a session and reads it on its dashboard", () =>
  Effect.gen(function* () {
    const sam = yield* signUp("Sam")
    const api = yield* apiAs(sam.cookie)
    yield* api.StartClimbSession({ sessionId, climberId: sam.climberId, plannedWorkout: null })
    yield* api.LogProblem({
      sessionId,
      problem: { problemId: ProblemId.make("p-1"), grade: "V4", attempts: 1, outcome: "Flash", styles: ["Slab"] },
    })
    // Strong: the reply waits until the dashboard has applied it.
    const finished = yield* api.FinishClimbSession({ sessionId, rpe: 6, notes: null }, { consistency: "strong" })
    expect(finished.reply.summary).toEqual({ problems: 1, attempts: 1, sends: 1, flashes: 1, hardestSend: "V4" })
    const dashboard = yield* api.ClimberDashboard.get(sam.climberId)
    expect(dashboard).toMatchObject({ openSessions: [], recent: [{ sessionId }] })
  }).pipe(Effect.provide(served()), Effect.scoped),
)

it.live("refuses another account's session and dashboard", () =>
  Effect.gen(function* () {
    const sam = yield* signUp("Sam")
    const alex = yield* signUp("Alex")
    yield* (yield* apiAs(sam.cookie)).StartClimbSession({ sessionId, climberId: sam.climberId, plannedWorkout: null })
    const theirs = yield* apiAs(alex.cookie)
    const logged = yield* theirs
      .LogProblem({
        sessionId,
        problem: { problemId: ProblemId.make("p-1"), grade: "V2", attempts: 2, outcome: "Send", styles: [] },
      })
      .pipe(Effect.flip)
    expect(logged._tag).toBe("NotYours")
    const session = yield* theirs.ClimbSessionDetail.get(sessionId).pipe(Effect.flip)
    expect(session._tag).toBe("NotYours")
    const dashboard = yield* theirs.ClimberDashboard.get(sam.climberId).pipe(Effect.flip)
    expect(dashboard._tag).toBe("NotYours")
  }).pipe(Effect.provide(served()), Effect.scoped),
)

it.live("refuses a call without a session", () =>
  Effect.gen(function* () {
    const sam = yield* signUp("Sam")
    const anonymous = yield* apiAs("")
    const started = yield* anonymous
      .StartClimbSession({ sessionId, climberId: sam.climberId, plannedWorkout: null })
      .pipe(Effect.flip)
    expect(started._tag).toBe("Unauthorized")
  }).pipe(Effect.provide(served()), Effect.scoped),
)

it.live("refuses a session after it signs out", () =>
  Effect.gen(function* () {
    const sam = yield* signUp("Sam")
    const api = yield* apiAs(sam.cookie)
    yield* api.ClimberDashboard.get(sam.climberId)
    const signedOut = yield* postJson("/api/auth/sign-out", {}, { cookie: sam.cookie })
    expect(signedOut.status).toBe(200)
    const read = yield* api.ClimberDashboard.get(sam.climberId).pipe(Effect.flip)
    expect(read._tag).toBe("Unauthorized")
  }).pipe(Effect.provide(served()), Effect.scoped),
)
