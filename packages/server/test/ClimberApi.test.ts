import * as Domain from "@alchemy.run/domain"
import { type Actor, climber } from "@climb/domain/Actor"
import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { ClimberApi } from "@climb/domain/ClimberApi.api"
import { Climbing, ClimbingHandlers } from "@climb/domain/Climbing.model"
import { ClimbSessionId } from "@climb/domain/ClimbSession/ClimbSession.id"
import { ProblemId } from "@climb/domain/ClimbSession/Problem"
import { signedInClient } from "@climb/domain/SignedIn.middleware"
import { expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import type * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import { AgentToken, SessionKey, SignedInLive, signSession } from "../src/Session.ts"

/** A fixed key in place of the deployed stage's random one. */
const SessionKeyTest = Layer.succeed(SessionKey, Effect.succeed(Redacted.make("a-test-session-key-a-test-session-key")))

// The model in one process: the same Layers the Worker uses, on the in-memory platform.
const World = SignedInLive.pipe(
  Layer.provideMerge(Climbing.layer(ClimbingHandlers).pipe(Layer.provide(Domain.InMemory))),
  Layer.provideMerge(SessionKeyTest),
  Layer.provideMerge(Layer.succeed(AgentToken, Redacted.make("an-agent-token-an-agent-token-an-agent-token"))),
)

/** An Api client whose calls carry a session signed for `actor`. */
const clientAs = (actor: Actor) =>
  ClimberApi.clientInProcess.pipe(Effect.provide(Layer.unwrap(Effect.map(signSession(actor), signedInClient))))

/** Each test gets a fresh model. */
const inWorld = <A, E>(effect: Effect.Effect<A, E, Scope.Scope | Layer.Success<typeof World>>) =>
  effect.pipe(Effect.scoped, Effect.provide(World))

const me = ClimberId.make("me")
const sessionId = ClimbSessionId.make("s-1")

it.live("logs a session and the dashboard follows it live", () =>
  inWorld(
    Effect.gen(function* () {
      const api = yield* clientAs(climber("me"))
      yield* api.StartClimbSession({ sessionId, climberId: me, plannedWorkout: null })
      yield* api.LogProblem({
        sessionId,
        problem: { problemId: ProblemId.make("p-1"), grade: "V4", attempts: 1, outcome: "Flash", styles: ["Slab"] },
      })
      const finished = yield* api.FinishClimbSession({ sessionId, rpe: 6, notes: null })
      expect(finished.reply.summary).toEqual({ problems: 1, attempts: 1, sends: 1, flashes: 1, hardestSend: "V4" })
      const dashboard = yield* api.ClimberDashboard.watch(me).pipe(
        Stream.map(({ state }) => state),
        Stream.filter((d) => d !== null && d.recent.length === 1),
        Stream.runHead,
        Effect.timeout("10 seconds"),
      )
      expect(dashboard).toMatchObject({ _tag: "Some", value: { openSessions: [], recent: [{ sessionId }] } })
    }),
  ),
)

it.live("refuses another climber's session and dashboard", () =>
  inWorld(
    Effect.gen(function* () {
      const mine = yield* clientAs(climber("me"))
      yield* mine.StartClimbSession({ sessionId, climberId: me, plannedWorkout: null })
      const theirs = yield* clientAs(climber("someone-else"))
      const logged = yield* theirs
        .LogProblem({
          sessionId,
          problem: { problemId: ProblemId.make("p-1"), grade: "V2", attempts: 2, outcome: "Send", styles: [] },
        })
        .pipe(Effect.flip)
      expect(logged._tag).toBe("NotYours")
      const read = yield* theirs.ClimberDashboard.get(me).pipe(Effect.flip)
      expect(read._tag).toBe("NotYours")
    }),
  ),
)

it.live("refuses a call without a session", () =>
  inWorld(
    Effect.gen(function* () {
      const anonymous = yield* ClimberApi.clientInProcess
      const started = yield* anonymous
        .StartClimbSession({ sessionId, climberId: me, plannedWorkout: null })
        .pipe(Effect.flip)
      expect(started._tag).toBe("Unauthorized")
    }),
  ),
)
