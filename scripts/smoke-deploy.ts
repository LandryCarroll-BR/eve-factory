// After a deploy (.github/workflows/deploy.yml): the app answers, Better Auth
// answers under /api/auth, and the Climbing Worker's MCP endpoint serves the
// dashboard read to the factory's agent token. Exits non-zero otherwise.
// Retries for a minute while the new Workers roll out.
//
//   CLIMB_MCP_URL=… FACTORY_AGENT_TOKEN=… bun scripts/smoke-deploy.ts
import { APP_URL } from "../agent/lib/deploy"

const PROTOCOL = "2026-07-28"
const DASHBOARD = "ClimberApi_ClimberDashboard_get"

const mcpUrl = process.env.CLIMB_MCP_URL
const token = process.env.FACTORY_AGENT_TOKEN
if (!mcpUrl || !token) {
  console.error("CLIMB_MCP_URL and FACTORY_AGENT_TOKEN must be set.")
  process.exit(2)
}

const checkApp = async (): Promise<void> => {
  const response = await fetch(APP_URL, { redirect: "follow" })
  if (!response.ok) throw new Error(`${APP_URL} answered ${response.status}`)
}

// Better Auth's health route: its routes are mounted, through the app Worker,
// on a Climbing Worker that started with its D1 binding.
const checkAuth = async (): Promise<void> => {
  const url = new URL("/api/auth/ok", APP_URL)
  const response = await fetch(url)
  if (response.status !== 200) throw new Error(`${url} answered ${response.status}`)
}

// A climber id that no account has. Its dashboard reads as null, which still
// shows the agent token works.
const NO_CLIMBER = "smoke-check"

// A stateless MCP call (protocol 2026-07-28): the version and the method go in
// headers and in the request's _meta, as effect/ai's server requires.
const checkMcp = async (): Promise<void> => {
  const response = await fetch(mcpUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": PROTOCOL,
      "Mcp-Method": "tools/call",
      "Mcp-Name": DASHBOARD,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: DASHBOARD,
        arguments: { key: NO_CLIMBER },
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  })
  const body = (await response.json().catch(() => null)) as {
    result?: { isError?: boolean; content?: Array<{ text?: string }> }
    error?: { message?: string }
  } | null
  if (!response.ok || body?.result === undefined) {
    throw new Error(`MCP answered ${response.status}: ${body?.error?.message ?? "no result"}`)
  }
  if (body.result.isError === true) {
    throw new Error(`MCP ${DASHBOARD} failed: ${(body.result.content?.[0]?.text ?? "").slice(0, 200)}`)
  }
}

const attempts = 6
for (let attempt = 1; ; attempt++) {
  try {
    await checkApp()
    await checkAuth()
    await checkMcp()
    console.log(`Smoke check passed: ${APP_URL} answers, Better Auth is up, and the MCP dashboard read works with the agent token.`)
    break
  } catch (error) {
    if (attempt >= attempts) {
      console.error(`Smoke check failed: ${error instanceof Error ? error.message : String(error)}`)
      process.exit(1)
    }
    console.warn(`Smoke check attempt ${attempt} failed, retrying: ${error instanceof Error ? error.message : String(error)}`)
    await new Promise((resolve) => setTimeout(resolve, 10_000))
  }
}
