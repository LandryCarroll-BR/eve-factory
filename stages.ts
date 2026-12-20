// Where each stage of Climb Log lives. The app Worker gets a fixed name, so its
// URL is known before a deploy: the deploy and preview workflows, `bun run urls`
// and the factory's deploy station all use it.
//
//   prod     https://climb-log.carroll-landry.workers.dev
//   pr-<N>   https://climb-log-pr-<N>.carroll-landry.workers.dev  (one per open PR)

/** The account's workers.dev subdomain. Not a secret. */
export const WORKERS_SUBDOMAIN = "carroll-landry"

/** A pull request's preview stage (.github/workflows/preview.yml). */
export const previewStage = (pr: number): string => `pr-${pr}`

/** Whether `stage` is a pull request's preview. */
export const isPreviewStage = (stage: string): boolean => /^pr-\d+$/.test(stage)

/**
 * The app Worker's script name, which is also its workers.dev hostname label:
 * lowercase letters, digits and dashes, at most 63 characters. Other stages
 * (such as `alchemy dev`'s `live_<user>`) are made to fit.
 */
export const appWorkerName = (stage: string): string => {
  if (stage === "prod") return "climb-log"
  const label = stage.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "")
  return `climb-log-${label}`.slice(0, 63).replace(/-+$/, "")
}

/** The app's URL on a stage. */
export const appUrl = (stage: string): string => `https://${appWorkerName(stage)}.${WORKERS_SUBDOMAIN}.workers.dev`
