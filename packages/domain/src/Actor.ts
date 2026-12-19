import * as Schema from "effect/Schema"
import { ClimberId } from "./Climber/Climber.id.ts"

/**
 * Who is acting. `SignedIn` provides it as the `CurrentActor` of each request.
 * A climber acts on their own data. An agent (such as a coaching agent) and the
 * system (policies) may act on any climber's.
 */
export const Actor = Schema.Union([
  Schema.TaggedStruct("Climber", { climberId: ClimberId }),
  Schema.TaggedStruct("Agent", { agentId: Schema.String }),
  Schema.TaggedStruct("System", { name: Schema.String }),
])
export type Actor = typeof Actor.Type

export const climber = (climberId: string): Actor => ({
  _tag: "Climber",
  climberId: ClimberId.make(climberId),
})
export const agent = (agentId: string): Actor => ({ _tag: "Agent", agentId })
export const system = (name: string): Actor => ({ _tag: "System", name })
