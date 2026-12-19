import { openai } from "@ai-sdk/openai"
import { defineEvalConfig } from "eve/evals"

// The judge (`t.judge`) calls OpenAI directly with OPENAI_API_KEY. Its default,
// `typesafe-ai/jev`, goes through the Vercel AI Gateway, which we don't use.
// It has to be a decision model (`openai.decisionModel`), and OpenAI serves
// decisions only on some models: `gpt-6.3-astra` is refused, `gpt-6-luna` works.
export default defineEvalConfig({
  judge: { model: openai.decisionModel("gpt-6-luna") },
  maxConcurrency: 1,
  timeoutMs: 15 * 60_000,
})
