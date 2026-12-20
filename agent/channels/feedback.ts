import { extractBearerToken } from "eve/channels/auth"
import { POST, defineChannel } from "eve/channels"
import { callGitHubApi } from "eve/channels/github"
import { feedbackIssue, isIntakeToken, parseFeedback } from "../lib/feedback"
import { FACTORY_REPOSITORY } from "../lib/sweeps"

// In-app feedback intake. The Climbing Worker (packages/server/src/Feedback.ts)
// forwards a signed-in climber's feedback here with FACTORY_INTAKE_TOKEN as a
// Bearer token. Code only: no model turn, no sandbox. The route files the
// feedback as an issue, as the GitHub App, labelled `factory` and `feedback`.
// The `labeled` webhook then starts an unattended run through
// agent/channels/github.ts, so app text never drives code directly.
//
// Needs FACTORY_INTAKE_TOKEN (at least 32 characters) and
// GITHUB_APP_INSTALLATION_ID next to the App's other env vars.

const json = (body: unknown, status: number) => Response.json(body, { status })

export default defineChannel({
  routes: [
    POST("/eve/v1/feedback", async (request) => {
      const presented = extractBearerToken(request.headers.get("authorization"))
      if (!isIntakeToken(presented, process.env.FACTORY_INTAKE_TOKEN)) {
        return json({ error: "Unauthorized" }, 401)
      }
      const feedback = parseFeedback(await request.json().catch(() => null))
      if (feedback === null) {
        return json({ error: "Expected { text: 1-2000 characters, tab? }" }, 400)
      }
      const installationId = Number(process.env.GITHUB_APP_INSTALLATION_ID)
      if (!Number.isSafeInteger(installationId) || installationId <= 0) {
        console.warn("Feedback intake: GITHUB_APP_INSTALLATION_ID is not set")
        return json({ error: "Feedback intake isn't set up" }, 503)
      }
      try {
        const { body } = await callGitHubApi<{ readonly number: number; readonly html_url: string }>({
          installationId,
          method: "POST",
          path: `/repos/${FACTORY_REPOSITORY.owner}/${FACTORY_REPOSITORY.name}/issues`,
          body: feedbackIssue(feedback),
        })
        console.info(`Feedback intake: filed issue #${body.number}`)
        return json({ number: body.number, url: body.html_url }, 201)
      } catch (error) {
        console.warn("Feedback intake: creating the issue failed", error)
        return json({ error: "Couldn't file the feedback" }, 502)
      }
    }),
  ],
})
