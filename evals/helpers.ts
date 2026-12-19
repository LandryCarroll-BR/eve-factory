// Shared matchers for the factory's evals. Every GitHub operation is a `bash`
// call, so only its command says whether it writes.

/** A bash command that changes the repository or GitHub. */
export const GITHUB_WRITE =
  /\bgit\s+(push|commit)\b|\bgh\s+(pr|issue)\s+(create|comment|close|edit|merge|ready|reopen)\b|\bgh\s+api\b.*\s(-X|--method)\s*(POST|PATCH|PUT|DELETE)\b/

/** Tools that change files in the checkout. */
export const FILE_WRITE_TOOLS = ["write_file", "edit_file"] as const
