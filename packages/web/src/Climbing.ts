import * as DomainEffectUI from "@alchemy.run/domain/EffectUI"
import { ClimberApi } from "@climb/domain/ClimberApi.api"

/**
 * The ClimberApi as Effect UI Commands and View stream queries. A View's
 * stream pushes every change, so screens stay live without refetching.
 */
export const ClimbingUI = DomainEffectUI.make(ClimberApi)
