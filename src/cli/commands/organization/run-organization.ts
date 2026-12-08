import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { parseArgs } from "node:util";
import { Command } from "@langchain/langgraph";
import { z } from "zod";
import {
  directionReviewSchema,
  finalReviewSchema,
} from "@/application/governance/index.js";
import { reportedExecutiveReportSchema } from "@/application/management/reporting/executive-report/index.js";
import { goalSpecSchema } from "@/contracts/goal.js";
import { sanitizeTerminalText } from "@/infrastructure/terminal/index.js";
import {
  createDevelopmentOrganizationGraph,
  type DevelopmentOrganizationState,
} from "@/workflows/development-organization/index.js";
import { runFinalResultDelivery } from "../delivery/index.js";
import {
  collectDirectionReviewAction,
  confirmDirectionAtTerminal,
} from "../../prompts/review/direction-review.js";
import {
  collectFinalReviewAction,
  confirmFinalReviewAtTerminal,
} from "../../prompts/review/final-review.js";

const usage =
  "organization --repo <path> --goal <objective> [--constraint <text>] [--share-path <file>] [--deliver]";

const reviewInterruptSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("direction-review"),
    review: z.lazy(() => directionReviewSchema),
  }),
  z.object({
    kind: z.literal("final-review"),
    review: z.lazy(() => finalReviewSchema),
    report: z.lazy(() => reportedExecutiveReportSchema),
    patch: z.string().optional(),
  }),
]);

export async function runOrganization(args: string[]): Promise<number> {
  try {
    const { values } = parseArgs({
      args,
      options: {
        repo: { type: "string" },
        goal: { type: "string" },
        constraint: { type: "string", multiple: true },
        "share-path": { type: "string", multiple: true },
        deliver: { type: "boolean" },
        help: { type: "boolean" },
      },
    });
    if (values.help) {
      console.log(usage);
      return 0;
    }
    if (!values.repo || !values.goal?.trim()) {
      console.error(usage);
      return 1;
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      console.error(
        "Organization execution requires an interactive terminal for Human reviews."
      );
      return 1;
    }

    const repositoryPath = realpathSync(values.repo);
    const goal = goalSpecSchema.parse({
      targetRepository: repositoryPath,
      objective: values.goal,
      constraints: values.constraint,
    });
    const human = {
      reviews: 0,
      confirmationAttempts: 0,
      confirmed: 0,
      waitMs: 0,
    };
    const timed = async <T>(interact: () => T | Promise<T>): Promise<T> => {
      const started = performance.now();
      try {
        return await interact();
      } finally {
        human.waitMs += performance.now() - started;
      }
    };
    const confirm = <T>(interact: () => T | null) =>
      timed(() => {
        human.confirmationAttempts++;
        const receipt = interact();
        if (receipt) human.confirmed++;
        return receipt;
      });
    const graph = createDevelopmentOrganizationGraph({
      phaseA: {
        confirmDirection: (request) =>
          confirm(() => confirmDirectionAtTerminal(request)),
      },
      phaseB: {
        resultReview: { sharePaths: values["share-path"] },
        finalReview: {
          confirm: (request) =>
            confirm(() => confirmFinalReviewAtTerminal(request)),
        },
      },
    });
    const config = { configurable: { thread_id: randomUUID() } };
    const stages: Record<string, { observedRuns: number; elapsedMs: number }> =
      {};
    const advance = async (input: Parameters<typeof graph.invoke>[0]) => {
      const opened = new Map<string, number>();
      const stream = await graph.stream(input, {
        ...config,
        streamMode: "tasks",
        subgraphs: true,
      });
      for await (const [namespace, event] of stream) {
        // Record only timings of finished child nodes. Never keep task input or output.
        if (namespace.length === 0) continue;
        if ("input" in event) {
          opened.set(event.id, performance.now());
          continue;
        }
        const start = opened.get(event.id);
        if (start === undefined || event.interrupts.length > 0) continue;
        opened.delete(event.id);
        const key = `${namespace[0].split(":")[0]}/${event.name}`;
        const entry = (stages[key] ??= { observedRuns: 0, elapsedMs: 0 });
        entry.observedRuns++;
        entry.elapsedMs += performance.now() - start;
      }
      return graph.getState(config);
    };

    let snapshot = await advance({ goal, repositoryPath });
    let state = snapshot.values as DevelopmentOrganizationState;
    while (!state.outcome) {
      const pending = snapshot.tasks.flatMap((task) => task.interrupts);
      const parsed = reviewInterruptSchema.safeParse(pending[0]?.value);
      if (pending.length !== 1 || !parsed.success) {
        console.error(
          "Organization stopped at an unsupported or unavailable review."
        );
        return 1;
      }
      const review = parsed.data;
      human.reviews++;
      const action =
        review.kind === "direction-review"
          ? await timed(() => collectDirectionReviewAction(review.review))
          : await timed(() =>
              collectFinalReviewAction({ ...review, patch: review.patch })
            );
      if (!action) {
        console.log(
          `Organization stopped at ${review.kind} without a Human action.`
        );
        return 2;
      }
      snapshot = await advance(new Command({ resume: action }));
      state = snapshot.values as DevelopmentOrganizationState;
    }
    console.log(
      sanitizeTerminalText(
        JSON.stringify(
          {
            goal,
            outcome: state.outcome,
            phases: {
              phaseA: state.phaseA && {
                staffingRounds: state.phaseA.staffingResult?.rounds,
                analysisDecisions: state.phaseA.collectedDecisions?.length,
                assessment: state.phaseA.analysisAssessment?.status,
                direction: state.phaseA.directionGovernanceResult?.status,
              },
              phaseB: state.phaseB && {
                handoff: state.phaseB.handoffResult?.status,
                execution: state.phaseB.assignmentExecutionResult?.status,
                integration: state.phaseB.finalResult?.status,
                review: state.phaseB.resultReview?.status,
                readiness:
                  state.phaseB.executiveReport?.status === "reported"
                    ? state.phaseB.executiveReport.readiness
                    : undefined,
              },
            },
            human: { ...human, waitMs: Math.round(human.waitMs) },
            stages: Object.fromEntries(
              Object.entries(stages).map(([name, value]) => [
                name,
                { ...value, elapsedMs: Math.round(value.elapsedMs) },
              ])
            ),
            ...(state.phaseB?.executiveReport?.status === "reported" && {
              executiveReport: state.phaseB.executiveReport,
            }),
          },
          null,
          2
        )
      )
    );
    if (values.deliver && state.outcome.acceptance === "accepted") {
      const delivery = await runFinalResultDelivery({
        finalReviewInput: state.phaseB?.finalReviewInput,
        finalReviewResult: state.phaseB?.finalReviewResult,
      });
      console.log(sanitizeTerminalText(JSON.stringify({ delivery }, null, 2)));
      if (
        [delivery.apply, delivery.commit, delivery.push].some(
          (result) =>
            result?.status === "failed" || result?.status === "blocked"
        )
      )
        return 1;
    }
    return state.outcome.termination.status === "finished" &&
      state.outcome.goalStatus === "satisfied"
      ? 0
      : 2;
  } catch {
    console.error(`Organization could not run. ${usage}`);
    return 1;
  }
}
