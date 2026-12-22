import { Story } from "@alchemy.run/domain/Story"
import { describe, it } from "@effect/vitest"
import { type Actor, agent, climber } from "../src/Actor.ts"
import { ClimberId } from "../src/Climber/Climber.id.ts"
import { ClimberDashboard, RECENT_SESSIONS } from "../src/Climber/ClimberDashboard.view.ts"
import { Climbing, ClimbingHandlers } from "../src/Climbing.model.ts"
import { AddCircuit, CircuitAdded } from "../src/ClimbSession/AddCircuit.command.ts"
import { AlreadyFinished } from "../src/ClimbSession/AlreadyFinished.rejection.ts"
import { ClimbSession } from "../src/ClimbSession/ClimbSession.aggregate.ts"
import { ClimbSessionDetail } from "../src/ClimbSession/ClimbSessionDetail.view.ts"
import { ClimbSessionDeleted, DeleteClimbSession } from "../src/ClimbSession/DeleteClimbSession.command.ts"
import { ClimbSessionFinished, FinishClimbSession } from "../src/ClimbSession/FinishClimbSession.command.ts"
import { InvalidAttempts, LogProblem, ProblemLogged } from "../src/ClimbSession/LogProblem.command.ts"
import { NotPlanned } from "../src/ClimbSession/NotPlanned.rejection.ts"
import { NotStarted } from "../src/ClimbSession/NotStarted.rejection.ts"
import { type Problem, ProblemId } from "../src/ClimbSession/Problem.ts"
import { ProblemRemoved, RemoveProblem } from "../src/ClimbSession/RemoveProblem.command.ts"
import { AlreadyStarted, ClimbSessionStarted, StartClimbSession } from "../src/ClimbSession/StartClimbSession.command.ts"
import { UnknownCircuit } from "../src/ClimbSession/UnknownCircuit.rejection.ts"
import { AttachVideo, VideoAttached } from "../src/ClimbSession/AttachVideo.command.ts"
import { RemoveVideo, VideoRemoved } from "../src/ClimbSession/RemoveVideo.command.ts"
import { TooManyVideos } from "../src/ClimbSession/TooManyVideos.rejection.ts"
import { UnknownProblem } from "../src/ClimbSession/UnknownProblem.rejection.ts"
import { MAX_VIDEOS, type Video, VideoId } from "../src/ClimbSession/Video.ts"
import { CurrentActor } from "../src/CurrentActor.context.ts"
import { NotYours } from "../src/NotYours.rejection.ts"
import { AdjustNextCycle, NextCycleAdjusted } from "../src/Training/AdjustNextCycle.command.ts"
import { CycleLengthOutOfRange } from "../src/Training/CycleLengthOutOfRange.rejection.ts"
import { ChangesPastWeeks } from "../src/Training/ChangesPastWeeks.rejection.ts"
import { CyclePlanned } from "../src/Training/CyclePlanned.event.ts"
import { CycleEnded } from "../src/Training/EndCycle.command.ts"
import { EndsInThePast } from "../src/Training/EndsInThePast.rejection.ts"
import { NoActivePlan } from "../src/Training/NoActivePlan.rejection.ts"
import {
  type Cycle,
  type CycleSettings,
  DEFAULT_WEEKS,
  dayOf,
  defaultsFor,
  generateCycle,
  isoOf,
  LATEST_START,
  type LinearSettings,
  type UndulatingSettings,
} from "../src/Training/Periodization.ts"
import { PlanTypeChanged } from "../src/Training/PlanTypeChanged.rejection.ts"
import { CycleRevised, ReviseCurrentCycle } from "../src/Training/ReviseCurrentCycle.command.ts"
import { PlanAlreadyActive, StartTrainingPlan } from "../src/Training/StartTrainingPlan.command.ts"
import { StartsTooEarly } from "../src/Training/StartsTooEarly.rejection.ts"
import { StopTrainingPlan, TrainingPlanStopped } from "../src/Training/StopTrainingPlan.command.ts"
import { AlreadyThatType, SwitchPlanType } from "../src/Training/SwitchPlanType.command.ts"
import { TrainingPlan } from "../src/Training/TrainingPlan.aggregate.ts"

const { advance, clock, given, provide, rejected, replied, then, view, when } = Story

/** Act as this actor for the following commands, as the SignedIn middleware would. */
const as = (actor: Actor) => provide(CurrentActor, actor)

const story = Story.make(Climbing, { layer: ClimbingHandlers })

const me = ClimberId.make("me")
const s1 = ClimbSession.ref("s-1")
const plan = TrainingPlan.ref(me)

/** A problem, with its keys in the schema's order (view assertions compare them in order). */
const problem = (
  id: string,
  { grade, attempts, outcome, styles = [] }: Omit<Problem, "problemId" | "styles"> & Partial<Pick<Problem, "styles">>,
): Problem => ({ problemId: ProblemId.make(id), grade, attempts, outcome, styles })
const flash = problem("p-1", { grade: "V4", attempts: 1, outcome: "Flash", styles: ["Crimp"] })
const send = problem("p-2", { grade: "V5", attempts: 4, outcome: "Send" })
const project = problem("p-3", { grade: "V6", attempts: 6, outcome: "Project" })

const started = new ClimbSessionStarted({ climberId: me, plannedWorkout: null })

describe("ClimbSession", () => {
  const plannedStart = new ClimbSessionStarted({ climberId: me, plannedWorkout: { cycle: 1, week: 1, slot: 0 } })
  const another4x4 = { type: "FourByFours" as const, low: "V3" as const, high: "V4" as const }
  const volume = { type: "VolumeCircuit" as const, low: "V2" as const, high: "V4" as const }
  const lapOn = (id: string, circuit: number): Problem => ({ ...problem(id, { grade: "V3", attempts: 2, outcome: "Send" }), circuit })

  it.effect("a planned session adds circuits and logs problems on them", () =>
    story(
      as(climber("me")),
      given(s1, plannedStart, new ProblemLogged({ problem: flash })),
      when(new AddCircuit({ sessionId: s1.id, circuit: another4x4 })),
      then(s1, new CircuitAdded({ circuit: another4x4 })),
      when(new AddCircuit({ sessionId: s1.id, circuit: volume })),
      then(s1, new CircuitAdded({ circuit: volume })),
      when(new LogProblem({ sessionId: s1.id, problem: lapOn("c2-0", 2) })),
      then(s1, new ProblemLogged({ problem: lapOn("c2-0", 2) })),
      view(ClimbSessionDetail, s1, (d) => d.circuits.length === 2 && d.circuits[1]?.type === "VolumeCircuit" &&
        d.problems.length === 2 && d.problems[1]?.circuit === 2),
      when(new LogProblem({ sessionId: s1.id, problem: lapOn("c3-0", 3) })),
      rejected(new UnknownCircuit({ circuit: 3 })),
    ),
  )

  it.effect("only the owner's active, planned session takes circuits", () => {
    const s2 = ClimbSession.ref("s-2")
    return story(
      as(climber("me")),
      when(new AddCircuit({ sessionId: s1.id, circuit: volume })),
      rejected(new NotStarted()),
      given(s1, started),
      when(new AddCircuit({ sessionId: s1.id, circuit: volume })),
      rejected(new NotPlanned()),
      when(new LogProblem({ sessionId: s1.id, problem: lapOn("c1-0", 1) })),
      rejected(new UnknownCircuit({ circuit: 1 })),
      given(s2, plannedStart),
      as(climber("other")),
      when(new AddCircuit({ sessionId: s2.id, circuit: volume })),
      rejected(new NotYours()),
      as(climber("me")),
      given(s2, new ClimbSessionFinished({
        climberId: me, plannedWorkout: { cycle: 1, week: 1, slot: 0 }, rpe: 5, notes: null,
        summary: { problems: 0, attempts: 0, sends: 0, flashes: 0, hardestSend: null },
      })),
      when(new AddCircuit({ sessionId: s2.id, circuit: volume })),
      rejected(new AlreadyFinished()),
    )
  })

  it.effect("only the owner or an agent can delete an existing session, and it cannot reopen", () =>
    story(
      as(climber("me")),
      when(new DeleteClimbSession({ sessionId: s1.id })),
      rejected(new NotStarted()),
      given(s1, started, new ProblemLogged({ problem: flash })),
      as(climber("other")),
      when(new DeleteClimbSession({ sessionId: s1.id })),
      rejected(new NotYours()),
      as(agent("coach")),
      when(new DeleteClimbSession({ sessionId: s1.id })),
      then(s1, new ClimbSessionDeleted({ climberId: me })),
      view(ClimberDashboard, me, { openSessions: [] }),
      view(ClimbSessionDetail, s1, { status: "Deleted", problems: [] }),
      when(new DeleteClimbSession({ sessionId: s1.id })),
      rejected(new NotStarted()),
      when(new LogProblem({ sessionId: s1.id, problem: flash })),
      rejected(new NotStarted()),
      when(new StartClimbSession({ sessionId: s1.id, climberId: me, plannedWorkout: null })),
      rejected(new AlreadyStarted()),
    ),
  )

  it.effect("deletion accounts for sessions outside the recent list", () => {
    const sessions = Array.from({ length: RECENT_SESSIONS + 2 }, (_, i) => ClimbSession.ref(`old-${i}`))
    return story(
      as(climber("me")),
      ...sessions.map((session) => given(session, started, new ClimbSessionFinished({
        climberId: me, plannedWorkout: null, rpe: 5, notes: null,
        summary: { problems: 1, attempts: 1, sends: 1, flashes: 1, hardestSend: "V4" },
      }))),
      when(new DeleteClimbSession({ sessionId: sessions[0]!.id })),
      then(sessions[0]!, new ClimbSessionDeleted({ climberId: me })),
      view(ClimberDashboard, me, (d) => d.weeks[0]?.sessions === RECENT_SESSIONS + 1),
      when(new DeleteClimbSession({ sessionId: sessions[2]!.id })),
      then(sessions[2]!, new ClimbSessionDeleted({ climberId: me })),
      view(ClimberDashboard, me, (d) => d.weeks[0]?.sessions === RECENT_SESSIONS &&
        d.recent.length === RECENT_SESSIONS && d.recent.at(-1)?.sessionId === sessions[1]!.id),
    )
  })

  it.effect("deleting finished sessions restores the next hardest send and drops empty weeks", () => {
    const s2 = ClimbSession.ref("s-2")
    return story(
      as(climber("me")),
      given(s1, started, new ProblemLogged({ problem: send })),
      given(s2, started, new ProblemLogged({ problem: flash })),
      given(s1, new ClimbSessionFinished({
        climberId: me, plannedWorkout: null, rpe: 6, notes: "hard",
        summary: { problems: 1, attempts: 4, sends: 1, flashes: 0, hardestSend: "V5" },
      })),
      given(s2, new ClimbSessionFinished({
        climberId: me, plannedWorkout: null, rpe: 5, notes: null,
        summary: { problems: 1, attempts: 1, sends: 1, flashes: 1, hardestSend: "V4" },
      })),
      when(new DeleteClimbSession({ sessionId: s1.id })),
      then(s1, new ClimbSessionDeleted({ climberId: me })),
      view(ClimbSessionDetail, s1, { status: "Deleted", problems: [], notes: null, rpe: null }),
      view(ClimberDashboard, me, (d) => d.recent.length === 1 && d.recent[0]?.sessionId === s2.id &&
        d.weeks.length === 1 && d.weeks[0]?.hardestSend === "V4" && d.weeks[0].sessions === 1 &&
        d.weeks[0].problems === 1 && d.weeks[0].sends === 1 && d.weeks[0].flashes === 1),
      when(new DeleteClimbSession({ sessionId: s2.id })),
      then(s2, new ClimbSessionDeleted({ climberId: me })),
      view(ClimberDashboard, me, { recent: [], weeks: [] }),
    )
  })

  it.effect("logs a flash, a send and a project, then finishes with their totals", () =>
    story(
      as(climber("me")),
      clock("2027-01-05T18:00:00Z"),
      when(new StartClimbSession({ sessionId: s1.id, climberId: me, plannedWorkout: null })),
      then(s1, started),
      when(new LogProblem({ sessionId: s1.id, problem: flash })),
      then(s1, new ProblemLogged({ problem: flash })),
      when(new LogProblem({ sessionId: s1.id, problem: send })),
      then(s1, new ProblemLogged({ problem: send })),
      when(new LogProblem({ sessionId: s1.id, problem: project })),
      then(s1, new ProblemLogged({ problem: project })),
      when(new FinishClimbSession({ sessionId: s1.id, rpe: 7, notes: "good crimps" })),
      then(
        s1,
        new ClimbSessionFinished({
          climberId: me,
          plannedWorkout: null,
          rpe: 7,
          notes: "good crimps",
          summary: { problems: 3, attempts: 11, sends: 2, flashes: 1, hardestSend: "V5" },
        }),
      ),
      replied({ summary: { problems: 3, attempts: 11, sends: 2, flashes: 1, hardestSend: "V5" as const } }),
      view(ClimbSessionDetail, s1, { status: "Finished", rpe: 7, problems: [flash, send, project] }),
    ),
  )

  it.effect("logging a problem again corrects it, and removing one takes it out", () =>
    story(
      as(climber("me")),
      given(s1, started, new ProblemLogged({ problem: send })),
      when(new LogProblem({ sessionId: s1.id, problem: { ...send, attempts: 3 } })),
      then(s1, new ProblemLogged({ problem: { ...send, attempts: 3 } })),
      view(ClimbSessionDetail, s1, { problems: [{ ...send, attempts: 3 }] }),
      when(new RemoveProblem({ sessionId: s1.id, problemId: send.problemId })),
      then(s1, new ProblemRemoved({ problemId: send.problemId })),
      when(new RemoveProblem({ sessionId: s1.id, problemId: send.problemId })),
      then(s1),
      view(ClimbSessionDetail, s1, { problems: [] }),
    ),
  )

  it.effect("refuses attempt counts that don't fit the outcome", () =>
    story(
      as(climber("me")),
      given(s1, started),
      when(new LogProblem({ sessionId: s1.id, problem: { ...flash, attempts: 2 } })),
      rejected(new InvalidAttempts({ reason: "a flash is sent on the first attempt" })),
      when(new LogProblem({ sessionId: s1.id, problem: { ...send, attempts: 1 } })),
      rejected(new InvalidAttempts({ reason: "a send on the first attempt is a flash" })),
      when(new LogProblem({ sessionId: s1.id, problem: { ...project, attempts: 0 } })),
      rejected(new InvalidAttempts({ reason: "attempts must be at least 1" })),
    ),
  )

  it.effect("refuses logging before the start and after the finish", () =>
    story(
      as(climber("me")),
      when(new LogProblem({ sessionId: s1.id, problem: flash })),
      rejected(new NotStarted()),
      given(
        s1,
        started,
        new ClimbSessionFinished({
          climberId: me,
          plannedWorkout: null,
          rpe: 5,
          notes: null,
          summary: { problems: 0, attempts: 0, sends: 0, flashes: 0, hardestSend: null },
        }),
      ),
      when(new LogProblem({ sessionId: s1.id, problem: flash })),
      rejected(new AlreadyFinished()),
      when(new FinishClimbSession({ sessionId: s1.id, rpe: 5, notes: null })),
      rejected(new AlreadyFinished()),
    ),
  )

  it.effect("only the climber or an agent may change a session", () =>
    story(
      given(s1, started),
      as(climber("someone-else")),
      when(new LogProblem({ sessionId: s1.id, problem: flash })),
      rejected(new NotYours()),
      when(new StartClimbSession({ sessionId: "s-2" as typeof s1.id, climberId: me, plannedWorkout: null })),
      rejected(new NotYours()),
      as(agent("coach")),
      when(new LogProblem({ sessionId: s1.id, problem: flash })),
      then(s1, new ProblemLogged({ problem: flash })),
    ),
  )

  it.effect("refuses starting a session twice", () =>
    story(
      as(climber("me")),
      when(new StartClimbSession({ sessionId: s1.id, climberId: me, plannedWorkout: null })),
      then(s1, started),
      when(new StartClimbSession({ sessionId: s1.id, climberId: me, plannedWorkout: null })),
      rejected(new AlreadyStarted()),
    ),
  )

  it.effect("refuses removing a problem or finishing before the start, and removing after the finish", () =>
    story(
      as(climber("me")),
      when(new RemoveProblem({ sessionId: s1.id, problemId: flash.problemId })),
      rejected(new NotStarted()),
      when(new FinishClimbSession({ sessionId: s1.id, rpe: 5, notes: null })),
      rejected(new NotStarted()),
      given(s1, started, new ProblemLogged({ problem: flash })),
      when(new FinishClimbSession({ sessionId: s1.id, rpe: 5, notes: null })),
      then(
        s1,
        new ClimbSessionFinished({
          climberId: me,
          plannedWorkout: null,
          rpe: 5,
          notes: null,
          summary: { problems: 1, attempts: 1, sends: 1, flashes: 1, hardestSend: "V4" },
        }),
      ),
      replied({ summary: { problems: 1, attempts: 1, sends: 1, flashes: 1, hardestSend: "V4" as const } }),
      when(new RemoveProblem({ sessionId: s1.id, problemId: flash.problemId })),
      rejected(new AlreadyFinished()),
    ),
  )

  it.effect("only the climber or an agent may finish a session", () =>
    story(
      given(s1, started),
      as(climber("someone-else")),
      when(new FinishClimbSession({ sessionId: s1.id, rpe: 8, notes: null })),
      rejected(new NotYours()),
      as(agent("coach")),
      when(new FinishClimbSession({ sessionId: s1.id, rpe: 8, notes: "logged by the coach" })),
      then(
        s1,
        new ClimbSessionFinished({
          climberId: me,
          plannedWorkout: null,
          rpe: 8,
          notes: "logged by the coach",
          summary: { problems: 0, attempts: 0, sends: 0, flashes: 0, hardestSend: null },
        }),
      ),
      replied({ summary: { problems: 0, attempts: 0, sends: 0, flashes: 0, hardestSend: null } }),
    ),
  )
})

describe("TrainingPlan", () => {
  const settings = { _tag: "Linear", baselineGrade: "V5", sessionsPerWeek: 3, weeks: DEFAULT_WEEKS } as const
  const cycle1 = generateCycle(1, dayOf("2027-01-04"), settings)

  it.effect("starts a cycle, then each cycle starts the next when it ends", () => {
    const adjusted = { ...settings, baselineGrade: "V6" } as const
    const cycle2 = generateCycle(2, dayOf("2027-04-12"), adjusted)
    const cycle3 = generateCycle(3, dayOf("2027-07-19"), adjusted)
    return story(
      as(climber("me")),
      clock("2027-01-03T12:00:00Z"),
      when(
        new StartTrainingPlan({ climberId: me, startsOn: dayOf("2027-01-04"), baselineGrade: "V5", sessionsPerWeek: 3 }),
      ),
      then(plan, new CyclePlanned({ climberId: me, cycle: cycle1 })),
      view(ClimberDashboard, me, { plan: { status: "Active", current: cycle1, next: settings } }),
      // Sent a new max during the cycle: the next one is planned around it.
      when(new AdjustNextCycle({ climberId: me, baselineGrade: "V6" })),
      then(plan, new NextCycleAdjusted({ settings: adjusted })),
      // CycleRollover scheduled EndCycle for the cycle's last day.
      clock("2027-04-12T00:00:00Z"),
      then(plan, new CycleEnded({ cycleNumber: 1 }), new CyclePlanned({ climberId: me, cycle: cycle2 })),
      view(ClimberDashboard, me, { plan: { status: "Active", current: cycle2, next: adjusted } }),
      advance("14 weeks"),
      then(plan, new CycleEnded({ cycleNumber: 2 }), new CyclePlanned({ climberId: me, cycle: cycle3 })),
    )
  })

  it.effect("a stopped plan starts no further cycles", () =>
    story(
      as(climber("me")),
      clock("2027-01-03T12:00:00Z"),
      when(
        new StartTrainingPlan({ climberId: me, startsOn: dayOf("2027-01-04"), baselineGrade: "V5", sessionsPerWeek: 3 }),
      ),
      then(plan, new CyclePlanned({ climberId: me, cycle: cycle1 })),
      when(new StopTrainingPlan({ climberId: me })),
      then(plan, new TrainingPlanStopped()),
      view(ClimberDashboard, me, { plan: { status: "Stopped", current: cycle1, next: settings } }),
      clock("2027-04-13T00:00:00Z"),
      then(plan),
      when(new AdjustNextCycle({ climberId: me, baselineGrade: "V6" })),
      rejected(new NoActivePlan()),
    ),
  )

  it.effect("refuses a second plan and cycles outside 3-4 months", () =>
    story(
      as(climber("me")),
      clock("2027-01-03T12:00:00Z"),
      when(
        new StartTrainingPlan({
          climberId: me,
          startsOn: dayOf("2027-01-04"),
          baselineGrade: "V5",
          sessionsPerWeek: 3,
          weeks: { capacity: 2, strength: 2, power: 2, deload: 1 },
        }),
      ),
      rejected(new CycleLengthOutOfRange({ totalWeeks: 7, min: 12, max: 17 })),
      when(
        new StartTrainingPlan({ climberId: me, startsOn: dayOf("2027-01-04"), baselineGrade: "V5", sessionsPerWeek: 3 }),
      ),
      then(plan, new CyclePlanned({ climberId: me, cycle: cycle1 })),
      when(
        new StartTrainingPlan({ climberId: me, startsOn: dayOf("2027-01-04"), baselineGrade: "V5", sessionsPerWeek: 3 }),
      ),
      rejected(new PlanAlreadyActive()),
      as(climber("someone-else")),
      when(new StopTrainingPlan({ climberId: me })),
      rejected(new NotYours()),
    ),
  )

  it.effect("refuses adjusting the next cycle outside 3-4 months, or for another climber", () =>
    story(
      as(climber("me")),
      clock("2027-01-03T12:00:00Z"),
      when(
        new StartTrainingPlan({ climberId: me, startsOn: dayOf("2027-01-04"), baselineGrade: "V5", sessionsPerWeek: 3 }),
      ),
      then(plan, new CyclePlanned({ climberId: me, cycle: cycle1 })),
      when(new AdjustNextCycle({ climberId: me, weeks: { capacity: 6, strength: 6, power: 5, deload: 1 } })),
      rejected(new CycleLengthOutOfRange({ totalWeeks: 18, min: 12, max: 17 })),
      as(climber("someone-else")),
      when(new AdjustNextCycle({ climberId: me, baselineGrade: "V6" })),
      rejected(new NotYours()),
      view(ClimberDashboard, me, { plan: { status: "Active", current: cycle1, next: settings } }),
    ),
  )

  it.effect("a restarted plan numbers on from the last cycle, and the old cycle's end does nothing", () => {
    const restarted = generateCycle(2, dayOf("2027-02-01"), settings)
    const after = generateCycle(3, restarted.endsOn, settings)
    return story(
      as(climber("me")),
      clock("2027-01-03T12:00:00Z"),
      when(
        new StartTrainingPlan({ climberId: me, startsOn: dayOf("2027-01-04"), baselineGrade: "V5", sessionsPerWeek: 3 }),
      ),
      then(plan, new CyclePlanned({ climberId: me, cycle: cycle1 })),
      clock("2027-01-20T12:00:00Z"),
      when(new StopTrainingPlan({ climberId: me })),
      then(plan, new TrainingPlanStopped()),
      when(
        new StartTrainingPlan({ climberId: me, startsOn: dayOf("2027-02-01"), baselineGrade: "V5", sessionsPerWeek: 3 }),
      ),
      then(plan, new CyclePlanned({ climberId: me, cycle: restarted })),
      // Cycle 1's scheduled end fires, but cycle 2 is current: nothing happens.
      clock(`${isoOf(cycle1.endsOn)}T00:00:00Z`),
      then(plan),
      clock(`${isoOf(restarted.endsOn)}T00:00:00Z`),
      then(plan, new CycleEnded({ cycleNumber: 2 }), new CyclePlanned({ climberId: me, cycle: after })),
    )
  })

  it.effect("a plan may start at most a week back, so its first cycle never ends in the past", () =>
    story(
      as(climber("me")),
      clock("2027-01-20T12:00:00Z"),
      when(
        new StartTrainingPlan({ climberId: me, startsOn: dayOf("2027-01-12"), baselineGrade: "V5", sessionsPerWeek: 3 }),
      ),
      rejected(new StartsTooEarly({ earliest: dayOf("2027-01-13") })),
      when(
        new StartTrainingPlan({ climberId: me, startsOn: dayOf("2027-01-13"), baselineGrade: "V5", sessionsPerWeek: 3 }),
      ),
      then(plan, new CyclePlanned({ climberId: me, cycle: generateCycle(1, dayOf("2027-01-13"), settings) })),
    ),
  )

  it.effect("a plan stops rather than plan a cycle past the last day it can hold", () => {
    const last = generateCycle(1, LATEST_START, settings)
    return story(
      as(climber("me")),
      clock(`${isoOf(LATEST_START)}T00:00:00Z`),
      when(new StartTrainingPlan({ climberId: me, startsOn: LATEST_START, baselineGrade: "V5", sessionsPerWeek: 3 })),
      then(plan, new CyclePlanned({ climberId: me, cycle: last })),
      clock(`${isoOf(last.endsOn)}T00:00:00Z`),
      then(plan, new CycleEnded({ cycleNumber: 1 }), new TrainingPlanStopped()),
    )
  })

  it.effect("an agent may start and adjust a climber's plan", () =>
    story(
      as(agent("coach")),
      clock("2027-01-03T12:00:00Z"),
      when(
        new StartTrainingPlan({ climberId: me, startsOn: dayOf("2027-01-04"), baselineGrade: "V5", sessionsPerWeek: 3 }),
      ),
      then(plan, new CyclePlanned({ climberId: me, cycle: cycle1 })),
      when(new AdjustNextCycle({ climberId: me, sessionsPerWeek: 4 })),
      then(plan, new NextCycleAdjusted({ settings: { ...settings, sessionsPerWeek: 4 } })),
    ),
  )
})

describe("ReviseCurrentCycle", () => {
  const settings: LinearSettings = { _tag: "Linear", baselineGrade: "V5", sessionsPerWeek: 3, weeks: DEFAULT_WEEKS }
  const start = dayOf("2027-01-04")
  const cycle1 = generateCycle(1, start, settings)
  const startPlan = [
    as(climber("me")),
    clock("2027-01-03T12:00:00Z"),
    when(new StartTrainingPlan({ climberId: me, startsOn: start, baselineGrade: "V5", sessionsPerWeek: 3 })),
    then(plan, new CyclePlanned({ climberId: me, cycle: cycle1 })),
  ] as const
  const revise = (to: CycleSettings, startsOn = start) => new ReviseCurrentCycle({ climberId: me, startsOn, settings: to })
  /** Cycle 1 replanned with `revised` from `startsOn`, keeping the workouts of its first `done` weeks. */
  const revised = (revisedSettings: CycleSettings, done: number, startsOn = start): Cycle => {
    const fresh = generateCycle(1, startsOn, revisedSettings)
    return {
      ...fresh,
      weeks: fresh.weeks.map((week, i) => (i < done ? { ...week, workouts: cycle1.weeks[i]!.workouts } : week)),
    }
  }

  it.effect("a longer phase moves the rollover later, and the old end passes quietly", () => {
    const longer = { ...settings, weeks: { ...DEFAULT_WEEKS, capacity: 6 } }
    const cycle = revised(longer, 2)
    return story(
      ...startPlan,
      clock("2027-01-20T12:00:00Z"),
      when(revise(longer)),
      then(plan, new CycleRevised({ climberId: me, cycle, next: longer })),
      view(ClimberDashboard, me, { plan: { status: "Active", current: cycle, next: longer } }),
      clock(`${isoOf(cycle1.endsOn)}T00:00:00Z`),
      then(plan),
      clock("2027-04-19T00:00:00Z"),
      then(
        plan,
        new CycleEnded({ cycleNumber: 1 }),
        new CyclePlanned({ climberId: me, cycle: generateCycle(2, dayOf("2027-04-19"), longer) }),
      ),
    )
  })

  it.effect("shorter phases move the rollover earlier", () => {
    const shorter = { ...settings, weeks: { capacity: 4, strength: 4, power: 3, deload: 1 } }
    return story(
      ...startPlan,
      clock("2027-01-20T12:00:00Z"),
      when(revise(shorter)),
      then(plan, new CycleRevised({ climberId: me, cycle: revised(shorter, 2), next: shorter })),
      clock("2027-03-29T00:00:00Z"),
      then(
        plan,
        new CycleEnded({ cycleNumber: 1 }),
        new CyclePlanned({ climberId: me, cycle: generateCycle(2, dayOf("2027-03-29"), shorter) }),
      ),
    )
  })

  it.effect("a new baseline replans from this week on, and the next cycle follows it", () => {
    const harder = { ...settings, baselineGrade: "V6" } as const
    const cycle = revised(harder, 2)
    return story(
      ...startPlan,
      clock("2027-01-20T12:00:00Z"),
      when(revise(harder)),
      then(plan, new CycleRevised({ climberId: me, cycle, next: harder })),
      clock(`${isoOf(cycle1.endsOn)}T00:00:00Z`),
      then(plan, new CycleEnded({ cycleNumber: 1 }), new CyclePlanned({ climberId: me, cycle: generateCycle(2, cycle1.endsOn, harder) })),
    )
  })

  it.effect("a revision also sets what the next cycle is generated from", () => {
    const fewer = { ...settings, sessionsPerWeek: 2 }
    return story(
      ...startPlan,
      when(new AdjustNextCycle({ climberId: me, baselineGrade: "V6" })),
      then(plan, new NextCycleAdjusted({ settings: { ...settings, baselineGrade: "V6" } })),
      when(revise(fewer)),
      then(plan, new CycleRevised({ climberId: me, cycle: revised(fewer, -1), next: fewer })),
    )
  })

  it.effect("a cycle can be pushed back after time off", () => {
    const later = dayOf("2027-02-01")
    return story(
      ...startPlan,
      clock("2027-02-15T12:00:00Z"),
      when(revise(settings, later)),
      then(plan, new CycleRevised({ climberId: me, cycle: revised(settings, 2, later), next: settings })),
      clock("2027-05-10T00:00:00Z"),
      then(plan, new CycleEnded({ cycleNumber: 1 }), new CyclePlanned({ climberId: me, cycle: generateCycle(2, dayOf("2027-05-10"), settings) })),
    )
  })

  it.effect("weeks already done keep their phase", () => {
    const strengthOnce = { ...settings, weeks: { capacity: 5, strength: 1, power: 7, deload: 1 } }
    return story(
      ...startPlan,
      // Week 7: the second strength week.
      clock("2027-02-15T12:00:00Z"),
      when(revise({ ...settings, weeks: { ...DEFAULT_WEEKS, capacity: 4, power: 5 } })),
      rejected(new ChangesPastWeeks({ firstEditableWeek: 7 })),
      // Cutting strength to the week already done turns this week to power.
      when(revise(strengthOnce)),
      then(plan, new CycleRevised({ climberId: me, cycle: revised(strengthOnce, 6), next: strengthOnce })),
    )
  })

  it.effect("refuses a cycle that would end by today, or outside 3-4 months, or someone else's", () =>
    story(
      as(climber("me")),
      when(revise(settings)),
      rejected(new NoActivePlan()),
      ...startPlan,
      when(revise({ ...settings, weeks: { capacity: 8, strength: 8, power: 2, deload: 0 } })),
      rejected(new CycleLengthOutOfRange({ totalWeeks: 18, min: 12, max: 17 })),
      // The last week: thirteen weeks would have ended yesterday.
      clock("2027-04-06T12:00:00Z"),
      when(revise({ ...settings, weeks: { ...DEFAULT_WEEKS, power: 3 } })),
      rejected(new EndsInThePast({ endsOn: dayOf("2027-04-05") })),
      as(climber("someone-else")),
      when(revise(settings)),
      rejected(new NotYours()),
      view(ClimberDashboard, me, { plan: { status: "Active", current: cycle1, next: settings } }),
    ),
  )
})

describe("Plan types", () => {
  const start = dayOf("2027-01-04")
  const linear: LinearSettings = { _tag: "Linear", baselineGrade: "V5", sessionsPerWeek: 3, weeks: DEFAULT_WEEKS }
  const strength: UndulatingSettings = {
    _tag: "Undulating",
    baselineGrade: "V5",
    sessionsPerWeek: 3,
    focus: "Strength",
    blockWeeks: 8,
    deloadWeeks: 1,
  }
  const power: UndulatingSettings = { ...strength, focus: "Power" }
  const capacity: UndulatingSettings = { ...strength, focus: "Capacity" }
  const startUndulating = new StartTrainingPlan({
    climberId: me,
    startsOn: start,
    baselineGrade: "V5",
    sessionsPerWeek: 3,
    type: "Undulating",
  })

  it.effect("an undulating plan moves its focus on each cycle", () => {
    const cycle1 = generateCycle(1, start, strength)
    const cycle2 = generateCycle(2, cycle1.endsOn, power)
    const cycle3 = generateCycle(3, cycle2.endsOn, capacity)
    return story(
      as(climber("me")),
      clock("2027-01-03T12:00:00Z"),
      when(startUndulating),
      then(plan, new CyclePlanned({ climberId: me, cycle: cycle1 })),
      view(ClimberDashboard, me, { plan: { status: "Active", current: cycle1, next: power } }),
      clock(`${isoOf(cycle1.endsOn)}T00:00:00Z`),
      then(plan, new CycleEnded({ cycleNumber: 1 }), new CyclePlanned({ climberId: me, cycle: cycle2 })),
      view(ClimberDashboard, me, { plan: { status: "Active", current: cycle2, next: capacity } }),
      clock(`${isoOf(cycle2.endsOn)}T00:00:00Z`),
      then(plan, new CycleEnded({ cycleNumber: 2 }), new CyclePlanned({ climberId: me, cycle: cycle3 })),
    )
  })

  it.effect("switching type ends the cycle today and starts the new type, and the old end passes quietly", () => {
    const cycle1 = generateCycle(1, start, linear)
    const switchedOn = dayOf("2027-02-17")
    const cycle2 = generateCycle(2, switchedOn, strength)
    const cycle3 = generateCycle(3, cycle2.endsOn, power)
    return story(
      as(climber("me")),
      clock("2027-01-03T12:00:00Z"),
      when(new StartTrainingPlan({ climberId: me, startsOn: start, baselineGrade: "V5", sessionsPerWeek: 3 })),
      then(plan, new CyclePlanned({ climberId: me, cycle: cycle1 })),
      clock("2027-02-17T12:00:00Z"),
      when(new SwitchPlanType({ climberId: me, type: "Linear" })),
      rejected(new AlreadyThatType({ type: "Linear" })),
      when(new SwitchPlanType({ climberId: me, type: "Undulating" })),
      then(plan, new CycleEnded({ cycleNumber: 1 }), new CyclePlanned({ climberId: me, cycle: cycle2 })),
      view(ClimberDashboard, me, { plan: { status: "Active", current: cycle2, next: power } }),
      // Cycle 1's scheduled end fires, but cycle 2 is current: nothing happens.
      clock(`${isoOf(cycle1.endsOn)}T00:00:00Z`),
      then(plan),
      clock(`${isoOf(cycle2.endsOn)}T00:00:00Z`),
      then(plan, new CycleEnded({ cycleNumber: 2 }), new CyclePlanned({ climberId: me, cycle: cycle3 })),
    )
  })

  it.effect("switching back to linear starts its default cycle today", () => {
    const today = dayOf("2027-01-20")
    return story(
      as(climber("me")),
      clock("2027-01-03T12:00:00Z"),
      when(startUndulating),
      then(plan, new CyclePlanned({ climberId: me, cycle: generateCycle(1, start, strength) })),
      clock("2027-01-20T09:00:00Z"),
      when(new SwitchPlanType({ climberId: me, type: "Linear" })),
      then(
        plan,
        new CycleEnded({ cycleNumber: 1 }),
        new CyclePlanned({ climberId: me, cycle: generateCycle(2, today, defaultsFor("Linear", "V5", 3)) }),
      ),
    )
  })

  it.effect("switching before the cycle has begun keeps its start", () =>
    story(
      as(climber("me")),
      clock("2027-01-01T12:00:00Z"),
      when(startUndulating),
      then(plan, new CyclePlanned({ climberId: me, cycle: generateCycle(1, start, strength) })),
      when(new SwitchPlanType({ climberId: me, type: "Linear" })),
      then(
        plan,
        new CycleEnded({ cycleNumber: 1 }),
        new CyclePlanned({ climberId: me, cycle: generateCycle(2, start, linear) }),
      ),
    ),
  )

  it.effect("a revision keeps the type, fixes the focus once the block has begun, and keeps the next focus", () => {
    const cycle1 = generateCycle(1, start, strength)
    const longer: UndulatingSettings = { ...strength, blockWeeks: 10 }
    const fresh = generateCycle(1, start, longer)
    const revised: Cycle = {
      ...fresh,
      weeks: fresh.weeks.map((week, i) => (i < 2 ? { ...week, workouts: cycle1.weeks[i]!.workouts } : week)),
    }
    return story(
      as(climber("me")),
      when(new SwitchPlanType({ climberId: me, type: "Undulating" })),
      rejected(new NoActivePlan()),
      clock("2027-01-03T12:00:00Z"),
      when(startUndulating),
      then(plan, new CyclePlanned({ climberId: me, cycle: cycle1 })),
      // Week 3.
      clock("2027-01-20T12:00:00Z"),
      when(new ReviseCurrentCycle({ climberId: me, startsOn: start, settings: linear })),
      rejected(new PlanTypeChanged()),
      when(new ReviseCurrentCycle({ climberId: me, startsOn: start, settings: capacity })),
      rejected(new ChangesPastWeeks({ firstEditableWeek: 3 })),
      when(new ReviseCurrentCycle({ climberId: me, startsOn: start, settings: longer })),
      then(plan, new CycleRevised({ climberId: me, cycle: revised, next: { ...longer, focus: "Power" } })),
      // The next block's focus is the climber's to pick.
      when(new AdjustNextCycle({ climberId: me, block: { focus: "Capacity", blockWeeks: 10, deloadWeeks: 2 } })),
      then(plan, new NextCycleAdjusted({ settings: { ...longer, focus: "Capacity", deloadWeeks: 2 } })),
      as(climber("someone-else")),
      when(new SwitchPlanType({ climberId: me, type: "Linear" })),
      rejected(new NotYours()),
    )
  })
})

describe("ClimberDashboard", () => {
  it.effect("lists open and finished sessions, and adds each week's progress", () => {
    const s2 = ClimbSession.ref("s-2")
    const finished = (summary: ClimbSessionFinished["summary"]) =>
      new ClimbSessionFinished({ climberId: me, plannedWorkout: null, rpe: 6, notes: null, summary })
    return story(
      as(climber("me")),
      // Tuesday and Thursday of the week of Monday 2027-01-04, then the next Monday.
      clock("2027-01-05T18:00:00Z"),
      given(s1, started),
      view(ClimberDashboard, me, (d) => d.openSessions.length === 1 && d.openSessions[0]!.sessionId === s1.id),
      given(s1, finished({ problems: 5, attempts: 9, sends: 4, flashes: 2, hardestSend: "V4" })),
      clock("2027-01-07T18:00:00Z"),
      given(s2, started, finished({ problems: 3, attempts: 8, sends: 2, flashes: 0, hardestSend: "V5" })),
      clock("2027-01-11T18:00:00Z"),
      given(ClimbSession.ref("s-3"), started, finished({ problems: 2, attempts: 2, sends: 2, flashes: 2, hardestSend: "V3" })),
      view(ClimberDashboard, me, (d) =>
        d.openSessions.length === 0 &&
        d.recent.map((r) => r.sessionId).join(",") === "s-3,s-2,s-1" &&
        JSON.stringify(d.weeks) ===
          JSON.stringify([
            { weekOf: "2027-01-04", sessions: 2, problems: 8, sends: 6, flashes: 2, hardestSend: "V5" },
            { weekOf: "2027-01-11", sessions: 1, problems: 2, sends: 2, flashes: 2, hardestSend: "V3" },
          ]),
      ),
    )
  })
})

describe("ClimbSession videos", () => {
  /** A video, with its keys in the schema's order. */
  const video = (id: string, problemId?: ProblemId): Video => ({
    videoId: VideoId.make(id),
    ...(problemId === undefined ? {} : { problemId }),
    seconds: 30,
    bytes: 9_000_000,
  })
  const finished = new ClimbSessionFinished({
    climberId: me, plannedWorkout: null, rpe: 6, notes: null,
    summary: { problems: 1, attempts: 1, sends: 1, flashes: 1, hardestSend: "V4" },
  })

  it.effect("attaches videos to a problem or the whole session, and removes them", () =>
    story(
      as(climber("me")),
      given(s1, started, new ProblemLogged({ problem: flash })),
      when(new AttachVideo({ sessionId: s1.id, video: video("v-1", flash.problemId) })),
      then(s1, new VideoAttached({ video: video("v-1", flash.problemId) })),
      when(new AttachVideo({ sessionId: s1.id, video: video("v-2") })),
      then(s1, new VideoAttached({ video: video("v-2") })),
      view(ClimbSessionDetail, s1, { videos: [video("v-1", flash.problemId), video("v-2")] }),
      when(new AttachVideo({ sessionId: s1.id, video: { ...video("v-2"), seconds: 12 } })),
      then(s1, new VideoAttached({ video: { ...video("v-2"), seconds: 12 } })),
      view(ClimbSessionDetail, s1, (d) => d.videos.length === 2 && d.videos[1]?.seconds === 12),
      when(new RemoveVideo({ sessionId: s1.id, videoId: VideoId.make("v-2") })),
      then(s1, new VideoRemoved({ videoId: VideoId.make("v-2") })),
      when(new RemoveVideo({ sessionId: s1.id, videoId: VideoId.make("v-2") })),
      then(s1),
      view(ClimbSessionDetail, s1, { videos: [video("v-1", flash.problemId)] }),
    ),
  )

  it.effect("refuses a video of a problem the session hasn't logged", () =>
    story(
      as(climber("me")),
      when(new AttachVideo({ sessionId: s1.id, video: video("v-1") })),
      rejected(new NotStarted()),
      given(s1, started, new ProblemLogged({ problem: flash })),
      when(new AttachVideo({ sessionId: s1.id, video: video("v-1", send.problemId) })),
      rejected(new UnknownProblem({ problemId: send.problemId })),
      as(climber("other")),
      when(new AttachVideo({ sessionId: s1.id, video: video("v-1") })),
      rejected(new NotYours()),
      when(new RemoveVideo({ sessionId: s1.id, videoId: VideoId.make("v-1") })),
      rejected(new NotYours()),
    ),
  )

  it.effect("removing a problem takes its videos with it", () =>
    story(
      as(climber("me")),
      given(
        s1,
        started,
        new ProblemLogged({ problem: flash }),
        new VideoAttached({ video: video("v-1", flash.problemId) }),
        new VideoAttached({ video: video("v-2") }),
      ),
      when(new RemoveProblem({ sessionId: s1.id, problemId: flash.problemId })),
      then(s1, new ProblemRemoved({ problemId: flash.problemId })),
      view(ClimbSessionDetail, s1, { videos: [video("v-2")] }),
      when(new AttachVideo({ sessionId: s1.id, video: video("v-3", flash.problemId) })),
      rejected(new UnknownProblem({ problemId: flash.problemId })),
    ),
  )

  it.effect("a finished session still takes videos of its problems", () =>
    story(
      as(climber("me")),
      given(s1, started, new ProblemLogged({ problem: flash }), new VideoAttached({ video: video("v-1") })),
      given(s1, finished),
      when(new AttachVideo({ sessionId: s1.id, video: video("v-2", flash.problemId) })),
      then(s1, new VideoAttached({ video: video("v-2", flash.problemId) })),
      when(new AttachVideo({ sessionId: s1.id, video: video("v-3", send.problemId) })),
      rejected(new UnknownProblem({ problemId: send.problemId })),
      when(new RemoveVideo({ sessionId: s1.id, videoId: VideoId.make("v-1") })),
      then(s1, new VideoRemoved({ videoId: VideoId.make("v-1") })),
      view(ClimbSessionDetail, s1, { status: "Finished", videos: [video("v-2", flash.problemId)] }),
      given(s1, new ClimbSessionDeleted({ climberId: me })),
      view(ClimbSessionDetail, s1, { status: "Deleted", videos: [] }),
      when(new AttachVideo({ sessionId: s1.id, video: video("v-4") })),
      rejected(new NotStarted()),
    ),
  )

  it.effect(`keeps at most ${MAX_VIDEOS} videos a session`, () => {
    const full = Array.from({ length: MAX_VIDEOS }, (_, i) => new VideoAttached({ video: video(`v-${i}`) }))
    return story(
      as(climber("me")),
      given(s1, started, ...full),
      when(new AttachVideo({ sessionId: s1.id, video: video("one-more") })),
      rejected(new TooManyVideos({ max: MAX_VIDEOS })),
      when(new AttachVideo({ sessionId: s1.id, video: { ...video("v-0"), seconds: 5 } })),
      then(s1, new VideoAttached({ video: { ...video("v-0"), seconds: 5 } })),
    )
  })
})
