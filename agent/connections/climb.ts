import { defineDynamic, defineMcpClientConnection } from "eve/connections"

// The deployed Climb Log, read through the Climbing Worker's MCP endpoint
// (packages/server/src/ClimbingMcp.ts). The factory signs in with
// FACTORY_AGENT_TOKEN and acts as the `climb-factory` agent, which may read
// any climber's data. The Worker serves reads only, and this connection
// refuses anything the server doesn't mark read-only.
//
// No connection without CLIMB_MCP_URL (the Worker's URL plus /mcp) and the
// token, so `eve dev` and CI discovery work without them.

/** The tools the Worker serves (`MCP_EXPOSED` in ClimbingMcp.ts). */
const READS = ["ClimberApi_ClimberDashboard_get", "ClimberApi_ClimbSessionDetail_get"]

export default defineDynamic(() => {
  const url = process.env.CLIMB_MCP_URL
  const token = process.env.FACTORY_AGENT_TOKEN
  if (!url || !token) return null
  return defineMcpClientConnection({
    url,
    description:
      "The deployed Climb Log app, read-only: a climber's dashboard (training plan, open and recent sessions, weekly progress) and one logged session's detail. Use it to check the deployed app after a change. Each account is its own climber, and its climber id is the account's user id: ask the user for the id to read, and don't guess one.",
    // Required for an authenticated dynamic connection: stable and not secret.
    instanceKey: new URL(url).host,
    auth: { principalType: "app", getToken: async () => ({ token }) },
    tools: { allow: READS },
    approval: ({ toolAnnotations }) => (toolAnnotations?.readOnlyHint === true ? "not-applicable" : "denied"),
  })
})
