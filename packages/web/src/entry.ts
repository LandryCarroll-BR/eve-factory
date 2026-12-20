import * as Domain from "@alchemy.run/domain"
import { ClimberId } from "@climb/domain/Climber/Climber.id"
import { ClimberApi } from "@climb/domain/ClimberApi.api"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as Layer from "effect/Layer"
import * as Socket from "effect/socket/Socket"
import { Component, Router } from "effect/ui"
import { BrowserHost, BrowserRouter } from "effect/ui/html"
import { App, AppRoute, appRouterOptions } from "./App.ts"
import { ClimbingUI } from "./Climbing.ts"
import { localToday } from "./format.ts"
import { SignIn } from "./SignIn.ts"

/** The one climber this deployment serves (see the server's `OWNER`). */
const CLIMBER = ClimberId.make("me")

/** Whether the browser carries a valid session cookie. */
const hasSession = Effect.gen(function* () {
  const client = yield* HttpClient.HttpClient
  const response = yield* client.execute(HttpClientRequest.get("/api/session"))
  return response.status === 204
}).pipe(Effect.orElseSucceed(() => false))

/**
 * The ClimberApi for the life of the app, on this origin, so the browser sends
 * the session cookie with every call and every watch. Commands go over HTTP;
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
    if (!(yield* hasSession)) return BrowserHost.mount(SignIn, {}, root)
    return BrowserHost.mount(
      App.pipe(Component.provide(ClimbingUI.layer)),
      Router.props(AppRoute).pipe(
        Effect.map(({ route }) => ({ route, climberId: CLIMBER, seed: crypto.randomUUID(), today: localToday(new Date()) })),
      ),
      root,
    ).pipe(Layer.provide([Connection, BrowserRouter.layerHash(appRouterOptions)]))
  }),
).pipe(Layer.provide(FetchHttpClient.layer))

Layer.launch(Main).pipe(Effect.runFork)
