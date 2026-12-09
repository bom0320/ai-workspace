import { randomUUID } from "node:crypto";
import { Command } from "@langchain/langgraph";
import { z } from "zod";
import {
  directionReviewSchema,
  finalReviewSchema,
} from "@/application/governance/index.js";
import { reportedExecutiveReportSchema } from "@/application/management/reporting/executive-report/index.js";
import {
  createDevelopmentOrganizationGraph,
  type DevelopmentOrganizationState,
} from "@/workflows/development-organization/index.js";
import {
  collectDirectionReviewAction,
  confirmDirectionAtTerminal,
} from "../../prompts/review/direction-review.js";
import {
  collectFinalReviewAction,
  confirmFinalReviewAtTerminal,
} from "../../prompts/review/final-review.js";

import { createExecutionMetrics } from "./execution-metrics.js";
import type { OrganizationInput } from "./organization-input.js";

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

export async function executeOrganization({
  goal,
  repositoryPath,
  sharePaths,
}: OrganizationInput) {
  const metrics = createExecutionMetrics();
  const graph = createDevelopmentOrganizationGraph({
    phaseA: {
      confirmDirection: (request) =>
        metrics.confirm(() => confirmDirectionAtTerminal(request)),
    },
    phaseB: {
      resultReview: { sharePaths: sharePaths },
      finalReview: {
        confirm: (request) =>
          metrics.confirm(() => confirmFinalReviewAtTerminal(request)),
      },
    },
  });
  const config = { configurable: { thread_id: randomUUID() } };
  const advance = async (input: Parameters<typeof graph.invoke>[0]) => {
    const observe = metrics.observeAdvance();
    const stream = await graph.stream(input, {
      ...config,
      streamMode: "tasks",
      subgraphs: true,
    });
    for await (const [namespace, event] of stream) observe(namespace, event);
    return graph.getState(config);
  };

  let snapshot = await advance({ goal, repositoryPath });
  let state = snapshot.values as DevelopmentOrganizationState;
  while (!state.outcome) {
    const pending = snapshot.tasks.flatMap((task) => task.interrupts);
    const parsed = reviewInterruptSchema.safeParse(pending[0]?.value);
    if (pending.length !== 1 || !parsed.success)
      return { status: "unavailable-review" } as const;
    const review = parsed.data;
    const action =
      review.kind === "direction-review"
        ? await metrics.review(() =>
            collectDirectionReviewAction(review.review)
          )
        : await metrics.review(() =>
            collectFinalReviewAction({ ...review, patch: review.patch })
          );
    if (!action) return { status: "cancelled", review: review.kind } as const;
    snapshot = await advance(new Command({ resume: action }));
    state = snapshot.values as DevelopmentOrganizationState;
  }
  return {
    status: "finished",
    state,
    outcome: state.outcome,
    metrics: metrics.snapshot(),
  } as const;
}
