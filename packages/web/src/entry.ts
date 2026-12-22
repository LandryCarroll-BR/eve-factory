import * as Domain from "@alchemy.run/domain"
import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { ClimberApi } from "@climb/domain/ClimberApi.api"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Layer from "effect/Layer"
import * as Socket from "effect/socket/Socket"
import { Component, Router } from "effect/ui"
import { BrowserHost, BrowserRouter } from "effect/ui/html"
import { App, AppRoute, appRouterOptions } from "./App.ts"
import { AuthClient } from "./auth.ts"
import { ClimbingUI } from "./Climbing.ts"
import { localToday } from "./format.ts"
import { SignIn } from "./SignIn.ts"

/**
 * Who Better Auth says is signed in. If it can't say, the app shows sign-in,
 * whose own call then says what went wrong.
 */
const signedIn = Effect.gen(function* () {
  const auth = yield* AuthClient
  return yield* auth.getSession
}).pipe(Effect.orElseSucceed(() => null))

/**
 * The ClimberApi for the life of the app, on this origin, so the browser sends
 * Better Auth's session cookie with every call and every watch. Commands go over HTTP;
 * each watch is a WebSocket to the Durable Object that owns what it reads,
 * which pushes every change.
 */
const Connection = ClimberApi.layerClient.pipe(
  Layer.provide(Domain.protocolWebSocket(`${location.origin}/api`)),
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
)

const root = document.getElementById("root")!

const Main = Layer.unwrap(
  Effect.gen(function* () {
    const user = yield* signedIn
    if (user === null) return BrowserHost.mount(SignIn, {}, root)
    // An account's user id is its climber id: the Api lets it act only on its own.
    const climberId = ClimberId.make(user.id)
    return BrowserHost.mount(
      App.pipe(Component.provide(ClimbingUI.layer)),
      Router.props(AppRoute).pipe(
        Effect.map(({ route }) => ({ route, climberId, name: user.name, seed: crypto.randomUUID(), today: localToday(new Date()) })),
      ),
      root,
    ).pipe(Layer.provide([Connection, BrowserRouter.layerHash(appRouterOptions)]))
  }),
).pipe(Layer.provide(FetchHttpClient.layer))

Layer.launch(Main).pipe(Effect.runFork)
