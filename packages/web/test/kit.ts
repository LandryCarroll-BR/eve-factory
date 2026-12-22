import * as Effect from "effect/Effect"
import { HtmlLocator, type HtmlPlay } from "effect/ui/html/testing"

type AnyPlay = HtmlPlay.HtmlPlay<any, any, any, any>

/** Pick `option` in the kit Select named `label`: open it, then press the option. */
export const pick = (play: AnyPlay, label: string, option: string) =>
  Effect.gen(function* () {
    yield* play.click(HtmlLocator.role("combobox", { name: label }))
    yield* play.click(HtmlLocator.role("option", { name: option }))
  })

/** Where the app's toasts show; a new notice replaces the last one. */
export const notice = HtmlLocator.role("region", { name: "Notifications" })
