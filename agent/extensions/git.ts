import git from "eve/extensions/git"

// GitHub instructions and the `pr` skill (commit, push, `gh pr create --draft`).
// With no `github` option the agent uses `gh` and `git` in its shell, which the
// sandbox signs in with GH_TOKEN (agent/sandbox.ts). Later: a GitHub App via
// Vercel Connect, with `authorize` limited to this repository.
export default git({})
