import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"

/** The problem names a circuit the session hasn't added. */
export class UnknownCircuit extends Domain.Rejection("UnknownCircuit", { circuit: Schema.Int }) {}
