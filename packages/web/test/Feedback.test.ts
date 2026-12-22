import { expect, it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as Layer from "effect/Layer"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { TestHost } from "effect/ui/testing"
import { Feedback } from "../src/Feedback.ts"

/** `fetch` answering every request with `response`, recording the JSON bodies it was sent. */
const fetchAnswering = (response: () => Response) => {
  const sent: Array<unknown> = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    sent.push({ path: new URL(request.url).pathname, body: await request.json() })
    return response()
  }) as typeof globalThis.fetch
  const layer = Layer.mergeAll(
    TestHost.layer(),
    // The app calls its own origin with a relative URL; under Node there is no
    // page to resolve it against, so give the client one.
    Layer.effect(
      HttpClient.HttpClient,
      Effect.map(HttpClient.HttpClient, HttpClient.mapRequest(HttpClientRequest.prependUrl("http://climb.test"))),
    ).pipe(Layer.provide(FetchHttpClient.layer), Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch))),
  )
  return { sent, layer }
}

const FIELD = HtmlLocator.label("What would make Ascent better?")

it.live("sends feedback and reports the filed issue", () => {
  const { sent, layer } = fetchAnswering(() =>
    Response.json({ number: 42, url: "https://github.com/x/y/issues/42" }, { status: 201 }),
  )
  return Effect.gen(function* () {
    const play = yield* HtmlPlay.make(Feedback, { tab: "Plan", open: true })
    const click = (name: string) => play.click(HtmlLocator.role("button", { name }))
    yield* play.expect(HtmlLocator.role("dialog", { name: "Send feedback" })).toExist()
    yield* click("Send")
    yield* play.expect(HtmlLocator.role("alert")).toHaveText("Write something first.")
    yield* play.type(FIELD, "  Show rest days on the plan  ")
    yield* click("Send")
    // The parent shows the filed issue; the sheet asks to close.
    yield* play.expect(HtmlLocator.role("alert")).toHaveCount(0)
    expect(play.root.emitted).toEqual([{ _tag: "Filed", number: 42, url: "https://github.com/x/y/issues/42" }, { _tag: "Closed" }])
    expect(sent).toEqual([{ path: "/api/feedback", body: { text: "Show rest days on the plan", tab: "Plan" } }])
  }).pipe(Effect.scoped, Effect.provide(layer))
})

it.live("keeps the text and says why when the server refuses", () => {
  const { layer } = fetchAnswering(() => new Response("Feedback isn't set up", { status: 503 }))
  return Effect.gen(function* () {
    const play = yield* HtmlPlay.make(Feedback, { tab: "Today", open: true })
    yield* play.type(FIELD, "Dark mode")
    yield* play.click(HtmlLocator.role("button", { name: "Send" }))
    yield* play.expect(HtmlLocator.role("alert")).toHaveText("Feedback isn't set up on this server.")
    yield* play.expect(FIELD).toHaveValue("Dark mode")
  }).pipe(Effect.scoped, Effect.provide(layer))
})
