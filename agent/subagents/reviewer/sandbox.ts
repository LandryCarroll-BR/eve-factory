import { defineParentSandbox } from "eve/sandbox"

// The orchestrator's sandbox (agent/sandbox.ts): its checkout, egress policy
// and GitHub auth. Nothing extra is built, and the sandbox ends with the
// orchestrator's session.
export default defineParentSandbox()
