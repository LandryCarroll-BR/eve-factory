import type { SessionUsageLimit } from "eve"

// Stops a run that loops instead of letting it spend without end. OpenAI is
// called directly (no AI Gateway), so eve reports no `costUsd`: this counts
// tokens. 2M new input tokens is about $4 on gpt-6.2-sol (the implementer)
// and $0.20 on gpt-6-luna. A session's usage includes its subagents' once
// they reply, and subagents without their own limit use this one. On the cap,
// an attended run asks a person to continue; an unattended run fails.
export const factorySessionUsage: SessionUsageLimit = ({ window }) =>
  window.inputTokens - window.cacheReadTokens >= 2_000_000 || window.outputTokens >= 200_000
