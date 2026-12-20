// Where Climb Log is deployed (stages.ts).
//
//   bun run urls                 prod, then each open PR's preview (needs `gh`)
//   bun scripts/urls.ts --stage pr-42   one stage's app URL, alone (preview.yml)
import { appUrl, previewStage } from "../stages.ts"

const args = process.argv.slice(2)
const stageFlag = args.indexOf("--stage")
if (stageFlag !== -1) {
  const stage = args[stageFlag + 1]
  if (!stage) {
    console.error("--stage needs a stage name, such as prod or pr-42.")
    process.exit(2)
  }
  console.log(appUrl(stage))
  process.exit(0)
}

console.log(`prod   ${appUrl("prod")}`)

const gh = Bun.spawnSync(["gh", "pr", "list", "--base", "main", "--state", "open", "--json", "number,title,isDraft"])
if (gh.exitCode !== 0) {
  console.error(`Couldn't list open PRs with gh: ${gh.stderr.toString().trim()}`)
  process.exit(1)
}
const prs = JSON.parse(gh.stdout.toString()) as Array<{ number: number; title: string; isDraft: boolean }>
if (prs.length === 0) console.log("No open PRs, so no previews.")
for (const pr of prs) {
  console.log(`#${pr.number}  ${appUrl(previewStage(pr.number))}  ${pr.isDraft ? "(draft) " : ""}${pr.title}`)
}
