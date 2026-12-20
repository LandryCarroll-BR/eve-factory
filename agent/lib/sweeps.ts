import { FACTORY_BRANCH_PREFIX } from "./checkout"
import { BOT_LOGIN, countMarkedComments } from "./intake"

// The scheduled sweeps (agent/schedules/). The parts that decide, kept here so
// they can be tested; the schedules do the GitHub calls.

/** The repository the factory works on. */
export const FACTORY_REPOSITORY = { owner: "LandryCarroll-BR", name: "eve-factory" } as const

/** A factory PR with no activity for this long gets one reminder. */
export const STALE_AFTER_DAYS = 7
export const STALE_MARKER = "<!-- climb-factory:stale -->"

const DAY_MS = 24 * 60 * 60 * 1000

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined

/**
 * The numbers of open PRs, from a page of `GET /repos/{o}/{r}/pulls`, that
 * the factory opened (a `factory/` head in this repository, not a fork) and
 * that nobody has touched for {@link STALE_AFTER_DAYS} days.
 */
export const stalePullRequests = (rawPulls: unknown, now: number): Array<number> => {
  if (!Array.isArray(rawPulls)) return []
  return rawPulls.flatMap((raw: unknown) => {
    const pull = asRecord(raw)
    const head = asRecord(pull?.head)
    const headRepo = asRecord(head?.repo)?.id
    const baseRepo = asRecord(asRecord(pull?.base)?.repo)?.id
    const updated = typeof pull?.updated_at === "string" ? Date.parse(pull.updated_at) : Number.NaN
    const number = pull?.number
    const isFactory =
      typeof head?.ref === "string" && head.ref.startsWith(FACTORY_BRANCH_PREFIX) && headRepo !== undefined && headRepo === baseRepo
    const isStale = Number.isFinite(updated) && now - updated >= STALE_AFTER_DAYS * DAY_MS
    return pull?.state === "open" && isFactory && isStale && typeof number === "number" ? [number] : []
  })
}

/** Whether a PR still needs its one reminder: the bot hasn't posted one yet. */
export const needsStaleNotice = (rawComments: unknown): boolean =>
  countMarkedComments(rawComments, STALE_MARKER, BOT_LOGIN) === 0

export const staleComment = (): string =>
  `No activity on this factory PR for ${STALE_AFTER_DAYS} days. Mention @climb-factory with what to change to continue it, or close it if it's no longer wanted. This is the only reminder.\n\n${STALE_MARKER}`
