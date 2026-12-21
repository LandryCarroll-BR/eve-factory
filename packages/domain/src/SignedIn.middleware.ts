import * as Headers from "effect/http/Headers"
import * as RpcMiddleware from "effect/rpc/RpcMiddleware"
import * as Schema from "effect/Schema"
import { CurrentActor } from "./CurrentActor.context.ts"

/** The request has no valid session. */
export class Unauthorized extends Schema.TaggedError<
  Unauthorized,
  { readonly brand: unique symbol }
>()("Unauthorized", {}) {}

/**
 * Authenticates a request and provides who is making it as the
 * {@link CurrentActor}. Authorization is up to each command's `decide` and each
 * view's `validate`. Browsers send Better Auth's session cookie (it also reaches live
 * reads' WebSocket upgrades); other clients send `Authorization: Bearer`.
 */
export class SignedIn extends RpcMiddleware.Service<SignedIn, { provides: CurrentActor }>()(
  "Climbing/SignedIn",
  { error: Unauthorized },
) {}

/** Client side, for clients that are not browsers: send this token with every call. */
export const signedInClient = (token: string) =>
  RpcMiddleware.layerClient(SignedIn, ({ request, next }) =>
    next({ ...request, headers: Headers.set(request.headers, "authorization", `Bearer ${token}`) }),
  )
