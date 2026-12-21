import * as Domain from "@alchemy.run/domain"
import { Climbing, ClimbingHandlers } from "@climb/domain/Climbing.model"
import { expect, it } from "@effect/vitest"
import { McpClient, McpProtocol } from "effect/ai"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpRouter from "effect/http/HttpRouter"
import * as Layer from "effect/Layer"
import * as Redacted from "effect/Redacted"
import { ClimbingMcp } from "../src/ClimbingMcp.ts"
import { Auth } from "../src/Auth.ts"
import { AgentToken, SignedInLive } from "../src/Session.ts"

const AGENT_TOKEN = "an-agent-token-an-agent-token-an-agent-token"

// The Worker's MCP endpoint over HTTP, in one process: the same Layers the
// Worker uses, on the in-memory platform.
const World = SignedInLive.pipe(
  Layer.provideMerge(Climbing.layer(ClimbingHandlers).pipe(Layer.provide(Domain.InMemory))),
  Layer.provideMerge(
    Layer.mergeAll(
      // The factory never has an account session: only its token counts here.
      Layer.succeed(Auth, { fetch: Effect.die("no auth routes"), getSession: () => Effect.succeed(null) }),
      Layer.succeed(AgentToken, Redacted.make(AGENT_TOKEN)),
    ),
  ),
)

const { handler } = HttpRouter.toWebHandler(ClimbingMcp.pipe(Layer.provide(World)), { disableLogger: true })

/** An MCP client whose requests reach {@link handler}, carrying `headers`. */
const clientWith = (headers: Record<string, string>) =>
  McpClient.layerHttp({
    name: "test",
    version: "1.0.0",
    url: "http://climb.test/mcp",
    protocol: McpProtocol.v2026_07_28,
    headers,
  }).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch, ((input, init) =>
        handler(new Request(input, init))) as typeof globalThis.fetch),
    ),
  )

const asAgent = clientWith({ authorization: `Bearer ${AGENT_TOKEN}` })

const DASHBOARD = "ClimberApi_ClimberDashboard_get"

it.live("lists only the exposed reads", () =>
  Effect.gen(function* () {
    const client = yield* McpClient.McpClient
    const tools = yield* client.listTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual(["ClimberApi_ClimbSessionDetail_get", DASHBOARD])
    expect(tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true)
  }).pipe(Effect.provide(asAgent)),
)

it.live("reads the dashboard with the agent token", () =>
  Effect.gen(function* () {
    const client = yield* McpClient.McpClient
    const tool = (yield* client.listTools()).find((t) => t.name === DASHBOARD)!
    const result = yield* client.callTool({ tool, arguments: { key: "me" } })
    expect(result.isError ?? false).toBe(false)
  }).pipe(Effect.provide(asAgent)),
)

it.live("refuses a wrong token", () =>
  Effect.gen(function* () {
    const client = yield* McpClient.McpClient
    const tool = (yield* client.listTools()).find((t) => t.name === DASHBOARD)!
    const result = yield* client.callTool({ tool, arguments: { key: "me" } })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain("Unauthorized")
  }).pipe(Effect.provide(clientWith({ authorization: "Bearer not-the-agent-token-not-the-agent-token" }))),
)
