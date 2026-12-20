import * as Domain from "@alchemy.run/domain"
import { IsoDate } from "./Periodization.ts"

/** A revised cycle must still end after today, so its rollover is still ahead. */
export class EndsInThePast extends Domain.Rejection("EndsInThePast", {
  /** The day after the revised cycle's last week. */
  endsOn: IsoDate,
}) {}
