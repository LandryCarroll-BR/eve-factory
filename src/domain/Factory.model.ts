/**
 * PLACEHOLDER: an empty domain model so typecheck and tests have an input.
 * It holds no business logic. Replace its members (or rename the model) when
 * the first real building block lands. Conventions: one block per
 * `<Noun>.<kind>.ts` file; this folder imports only `@alchemy.run/domain` and `effect`.
 */
import * as Domain from "@alchemy.run/domain"

export class Factory extends Domain.Model("Factory", {
  aggregates: [],
  views: [],
  policies: [],
  projections: [],
  streams: [],
}) {}
