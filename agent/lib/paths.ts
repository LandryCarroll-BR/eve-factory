// Path rules shared by the approval policy and the deploy station. No imports:
// the deploy tool's workflow body uses it, and that bundle can't reach Node.js.

/** Files whose changes a person approves: infra, CI, secrets, the agent. */
export const SENSITIVE_PATH = /(^|\/)(alchemy\.run\.ts|stages\.ts$|\.github\/|\.env[^/]*$|agent\/)/
