import { localDev } from "eve/channels/auth"
import { eveChannel } from "eve/channels/eve"

// HTTP session routes. Local development only for now, and local callers may
// stub tools, so evals can run without opening real pull requests.
const authenticate = localDev()

export default eveChannel({
  auth: async (request) => {
    const caller = await authenticate(request)
    return caller ? { ...caller, allowToolStubs: true } : null
  },
})
