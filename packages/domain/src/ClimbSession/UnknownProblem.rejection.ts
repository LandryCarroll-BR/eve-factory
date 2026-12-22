import * as Domain from "@alchemy.run/domain"
import { ProblemId } from "./Problem.ts"

/** The video names a problem the session hasn't logged. */
export class UnknownProblem extends Domain.Rejection("UnknownProblem", { problemId: ProblemId }) {}
