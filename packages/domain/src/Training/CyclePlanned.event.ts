import * as Domain from "@alchemy.run/domain"
import { ClimberId } from "../Climber/Climber.id.ts"
import { Cycle } from "./Periodization.ts"

/** A training cycle was generated. It carries the whole schedule, so readers never repeat the template. */
export class CyclePlanned extends Domain.Event("CyclePlanned", { climberId: ClimberId, cycle: Cycle }) {}
