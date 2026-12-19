// Operator script: send one request to the deployed factory, print what it does,
// and answer its approvals. Only opening a pull request (`gh pr create`) is
// approved; any other approval is denied and reported, so a person decides.
//
//   bun scripts/factory-run.ts "<request>"            # deployed (EVE_OPERATOR_* from .env.local)
//   FACTORY_URL=http://127.0.0.1:2000 bun scripts/factory-run.ts "<request>"
import { Client } from "eve/client"

const request = process.argv.slice(2).join(" ").trim()
if (request.length === 0) {
  console.error('usage: bun scripts/factory-run.ts "<request>"')
  process.exit(2)
}

const baseUrl = process.env.FACTORY_URL ?? "https://eve-factory-neon.vercel.app"
const local = baseUrl.startsWith("http://127.0.0.1") || baseUrl.startsWith("http://localhost")
const client = new Client({
  baseUrl,
  ...(local
    ? {}
    : {
        auth: {
          basic: {
            username: process.env.EVE_OPERATOR_USER ?? "",
            password: process.env.EVE_OPERATOR_PASSWORD ?? "",
          },
        },
      }),
})

const APPROVE = /\bgh\s+pr\s+create\b/
const MAX_ROUNDS = 5

type Loose = Record<string, unknown>
const asObject = (value: unknown): Loose => (typeof value === "object" && value !== null ? (value as Loose) : {})
const short = (value: unknown, max = 160) => {
  const text = typeof value === "string" ? value : JSON.stringify(value)
  const line = (text ?? "").replace(/\s+/g, " ")
  return line.length > max ? `${line.slice(0, max)}…` : line
}

/** One line per tool call, so the run can be followed live. */
const follow = async (delivery: { stream: () => AsyncIterable<unknown> }) => {
  for await (const raw of delivery.stream()) {
    const event = asObject(raw)
    const data = asObject(event.data)
    if (event.type === "call.requested") {
      const capability = asObject(data.capability)
      const input = asObject(data.input)
      const name = String(capability.name ?? "?")
      const detail = input.command ?? input.path ?? input.filePath ?? input.name ?? input.steps ?? ""
      console.log(`→ ${name} ${short(detail)}`)
    } else if (event.type === "call.settled" && data.outcome !== "completed" && data.outcome !== undefined) {
      console.log(`  ✗ ${String(data.outcome)} ${short(data.error ?? "")}`)
    } else if (event.type === "interaction.opened") {
      console.log(`? approval requested: ${short(data, 300)}`)
    }
  }
}

const started = Date.now()
const { session, delivery } = await client.sessions.create({ message: request })
console.log(`session ${delivery.sessionId} at ${baseUrl}\n`)
await follow(delivery)
let result = await delivery.result()

for (let round = 0; round < MAX_ROUNDS && result.status === "awaiting-input"; round++) {
  const answers = result.interactions.map((interaction) => {
    const text = JSON.stringify(interaction)
    const approve = APPROVE.test(text)
    console.log(`${approve ? "✓ approving" : "✗ denying"}: ${short(text, 300)}`)
    return { interactionId: interaction.interactionId, optionId: approve ? "approve" : "deny" }
  })
  const resumed = await session.respond(answers)
  await follow(resumed)
  result = await resumed.result()
}

console.log(`\nstatus: ${result.status} (${Math.round((Date.now() - started) / 1000)}s)`)
if (result.error) console.log(`error: ${short(result.error, 500)}`)
console.log(`\n${result.reply ?? ""}`)
