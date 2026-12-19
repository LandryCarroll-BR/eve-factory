import { otel } from "eve/instrumentation/otel"

// Record every session's prompts, tool calls and replies, whatever its
// audience. Adapted from Foreman's agent/instrumentation/otel.ts.
//
// eve's default records content only for public conversations and in
// development. Anything else (an operator session, a GitHub issue run) shows
// up in Vercel Agent Runs as empty spans, and its run data is deleted when the
// run ends. A factory's runs are how its operator sees what it did and why, so
// content is kept for every session.
//
// The cost: Agent Runs holds the request text, code excerpts and model output
// for as long as traces are retained. Narrow the policy, or delete this file,
// if that content shouldn't live there.
export default otel({
  resource: { "deployment.environment": process.env.VERCEL_ENV ?? "development" },
  tracePolicy: () => ({ emit: true, recordInputs: true, recordOutputs: true }),
})
