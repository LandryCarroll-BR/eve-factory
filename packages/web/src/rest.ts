import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

/** A rest under way: when it ends (epoch ms), and how long it is in all (seconds), for the countdown ring. */
export const Rest = Schema.Struct({ ends: Schema.Finite, total: Schema.Int })
export type Rest = typeof Rest.Type

/** Where a session's rest is kept, so it outlives the page: switching apps, a reload, or closing the app. */
export interface RestStoreShape {
  readonly load: (sessionId: string) => Effect.Effect<Option.Option<Rest>>
  readonly save: (sessionId: string, rest: Rest) => Effect.Effect<void>
  readonly clear: (sessionId: string) => Effect.Effect<void>
}

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Rest))

const key = (sessionId: string) => `ascent:rest:${sessionId}`

/** The page's `localStorage`, or nothing where there is none or it refuses (private mode, a full quota). */
const storage = (): Storage | undefined => {
  try {
    return globalThis.localStorage ?? undefined
  } catch {
    return undefined
  }
}

/** Rest kept in the browser's `localStorage`. Storage that fails is ignored: the timer then lasts only as long as the page. */
const browserStore = (): RestStoreShape => ({
  load: (sessionId) =>
    Effect.sync(() => {
      try {
        const raw = storage()?.getItem(key(sessionId))
        return raw == null ? Option.none() : decode(raw)
      } catch {
        return Option.none()
      }
    }),
  save: (sessionId, rest) =>
    Effect.sync(() => {
      try {
        storage()?.setItem(key(sessionId), JSON.stringify(rest))
      } catch {
        // Nowhere to keep it: the rest still runs while the page is open.
      }
    }),
  clear: (sessionId) =>
    Effect.sync(() => {
      try {
        storage()?.removeItem(key(sessionId))
      } catch {
        // Nothing was kept.
      }
    }),
})

/** Rest kept in memory, for tests. */
export const memoryRestStore = (): RestStoreShape => {
  const rests = new Map<string, Rest>()
  return {
    load: (sessionId) => Effect.sync(() => Option.fromNullishOr(rests.get(sessionId))),
    save: (sessionId, rest) => Effect.sync(() => void rests.set(sessionId, rest)),
    clear: (sessionId) => Effect.sync(() => void rests.delete(sessionId)),
  }
}

/** Where rest is kept. The default is the browser's `localStorage`; tests provide {@link memoryRestStore}. */
export const RestStore = Context.Reference<RestStoreShape>("climb/RestStore", { defaultValue: browserStore })
