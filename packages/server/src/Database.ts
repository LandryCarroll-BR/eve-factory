import * as Cloudflare from "@alchemy.run/cloudflare"

/** Better Auth's users, accounts and sessions: one D1 database per stage, migrated on deploy. */
export const AuthDb = Cloudflare.D1.Database("AuthDb")
