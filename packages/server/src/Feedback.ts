import * as Config from "effect/Config"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import { HttpServerRequest } from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import { climberOf } from "./Session.ts"

/** The longest feedback accepted, in characters. The factory checks the same limit. */
export const MAX_FEEDBACK_LENGTH = 2000

/** Where feedback goes: the software factory's intake route and its token. */
export interface FactoryIntakeConfig {
  readonly url: string
  readonly token: Redacted.Redacted<string>
}

/** The factory's intake, or none when this stage doesn't send feedback anywhere. */
export class FactoryIntake extends Context.Service<FactoryIntake, Option.Option<FactoryIntakeConfig>>()(
  "Climbing/FactoryIntake",
) {}

/**
 * Read from `FACTORY_INTAKE_URL` (the factory's `/eve/v1/feedback`) and
 * `FACTORY_INTAKE_TOKEN` (at least 32 characters) at deploy time. Alchemy binds
 * them to the Worker when they are set. Both are optional: without them,
 * `/api/feedback` answers 503, so `plan` and `dev` don't need them.
 */
export const FactoryIntakeLive = Layer.effect(
  FactoryIntake,
  Config.all({
    url: Config.String("FACTORY_INTAKE_URL"),
    token: Config.schema(Schema.Redacted(Schema.String.check(Schema.isMinLength(32))), "FACTORY_INTAKE_TOKEN"),
  }).pipe(Config.option),
)

const Tab = Schema.Literals(["Today", "Log", "Plan", "Progress"])

/** What the app sends. */
const FeedbackBody = Schema.Struct({ text: Schema.String, tab: Schema.optional(Tab) })

/** What the factory answers when it files the issue. */
const Filed = Schema.Struct({ number: Schema.Int, url: Schema.String })

/**
 * `POST /api/feedback { text, tab? }`: a signed-in climber's feedback, sent on
 * to the software factory, which files it as a GitHub issue. Answers
 * `201 { number, url }`. The agent token isn't a climber session, so the
 * factory can't file work to itself.
 */
export const feedbackRoute = Effect.gen(function* () {
  const request = yield* HttpServerRequest
  if (request.method !== "POST") return HttpServerResponse.empty({ status: 405 })
  const climber = yield* climberOf(request.headers)
  if (Option.isNone(climber)) return HttpServerResponse.text("Sign in first", { status: 401 })
  const intake = yield* FactoryIntake
  if (Option.isNone(intake)) return HttpServerResponse.text("Feedback isn't set up", { status: 503 })
  const body = yield* request.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(FeedbackBody)),
    Effect.map(({ text, tab }) => ({ text: text.trim(), ...(tab === undefined ? {} : { tab }) })),
    Effect.option,
  )
  if (Option.isNone(body) || body.value.text.length === 0 || body.value.text.length > MAX_FEEDBACK_LENGTH) {
    return HttpServerResponse.text(`Expected { text: 1-${MAX_FEEDBACK_LENGTH} characters, tab? }`, { status: 400 })
  }
  const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatus((status) => status === 201))
  const filed = yield* client
    .execute(
      HttpClientRequest.post(intake.value.url).pipe(
        HttpClientRequest.bearerToken(Redacted.value(intake.value.token)),
        HttpClientRequest.acceptJson,
        HttpClientRequest.bodyJsonUnsafe(body.value),
      ),
    )
    .pipe(
      Effect.flatMap((response) => response.json),
      Effect.flatMap(Schema.decodeUnknownEffect(Filed)),
      Effect.tapError((error) => Effect.logWarning("Feedback intake failed", error)),
      Effect.option,
    )
  if (Option.isNone(filed)) return HttpServerResponse.text("Couldn't send the feedback", { status: 502 })
  return yield* HttpServerResponse.json(filed.value, { status: 201 })
})
