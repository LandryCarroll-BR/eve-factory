import { defineAgent } from "eve"
import { openai } from "eve/models/openai"

// Calls OpenAI directly (no Vercel AI Gateway). Reads OPENAI_API_KEY:
// from .env.local locally, from the Vercel project's env vars when deployed.
export default defineAgent({
  model: openai("gpt-6.3-astra"),
})
