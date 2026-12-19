import { disableTool } from "eve/tools"

// A read-only station: no file edits (agent/lib/approval.ts also denies them).
export default disableTool()
