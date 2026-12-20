import * as DomainAi from "@alchemy.run/domain/Ai"
import { ClimberApi } from "@climb/domain/ClimberApi.api"
import { McpProtocol, McpServer } from "effect/ai"
import * as Layer from "effect/Layer"

/**
 * The calls the MCP endpoint serves. Reads only: the factory checks the
 * deployed app with them and can't change a climber's data. Each call names
 * a read on purpose, so a view the Api adds later isn't served by accident.
 */
export const MCP_EXPOSED = ["ClimberDashboard.get", "ClimbSessionDetail.get"] as const

/**
 * `ClimberApi`'s reads as MCP tools at `/mcp`, for the software factory
 * (`agent/connections/climb.ts`). Each call carries the MCP request's headers
 * to the Api's `SignedIn` middleware, so the factory signs in with its agent
 * token like any other client. Request-scoped, because a Worker keeps no
 * server running between requests.
 */
export const ClimbingMcp = DomainAi.toMcp(ClimberApi, { expose: MCP_EXPOSED }).pipe(
  Layer.provide(
    McpServer.layerHttpRequestScoped({
      name: "climb-log",
      version: "1.0.0",
      description: "Read a climber's dashboard and logged sessions in Climb Log.",
      path: "/mcp",
      protocols: [McpProtocol.v2026_07_28],
    }),
  ),
)
