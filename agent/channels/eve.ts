import { httpBasic, localDev } from "eve/channels/auth"
import { eveChannel } from "eve/channels/eve"

// HTTP session routes.
// - Deployed: one operator, HTTP Basic with EVE_OPERATOR_USER and
//   EVE_OPERATOR_PASSWORD (Vercel env vars). Unset credentials reject everyone.
//   `eve remote connect --url https://user:pass@<deployment>` sends them.
// - `eve dev`: local callers, who may also stub tools so evals run without
//   opening real pull requests.
const operator = httpBasic(
  {
    username: process.env.EVE_OPERATOR_USER ?? "",
    password: process.env.EVE_OPERATOR_PASSWORD ?? "",
  },
  { realm: "climb-factory" },
)
const authenticateLocal = localDev()

export default eveChannel({
  // localDev() matches only on a dev server, so production falls through to
  // the operator.
  auth: [
    async (request) => {
      const caller = await authenticateLocal(request)
      return caller ? { ...caller, allowToolStubs: true } : null
    },
    operator,
  ],
})
