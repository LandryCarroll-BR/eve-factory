import * as Effect from "effect/Effect"
import type { Actor } from "./Actor.ts"
import type { ClimberId } from "./Climber/Climber.id.ts"
import { CurrentActor } from "./CurrentActor.context.ts"
import { NotYours } from "./NotYours.rejection.ts"

/** Whether `actor` may act on `owner`'s data: the climber themself, an agent, or the system. */
export const allows = (actor: Actor, owner: ClimberId): boolean =>
  actor._tag !== "Climber" || actor.climberId === owner

/**
 * Fails with {@link NotYours} unless the current actor may act on `owner`'s data.
 * `null` (data that has no owner yet) is allowed, so a client can watch for it to appear.
 */
export const mayActFor = Effect.fn(function* (owner: ClimberId | null) {
  if (owner === null) return
  if (!allows(yield* CurrentActor, owner)) return yield* new NotYours()
})
