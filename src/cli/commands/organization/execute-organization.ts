import type { HumanConfirmation } from "@/infrastructure/terminal/index.js";
import { log, spinner } from "@clack/prompts";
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
import { collectDirectionReviewAction } from "../../prompts/review/direction-review.js";
import { collectFinalReviewAction } from "../../prompts/review/final-review.js";

import { createExecutionMetrics } from "./execution-metrics.js";
import type { OrganizationInput } from "./organization-input.js";

const progressStages: Record<string, string> = {
  "run-staffing": "CEO Staffing",
  "execute-next-specialist": "Independent analysis",
  "compare-specialist-decisions": "Decision comparison",
  "assess-analysis": "Analysis assessment",
  "prepare-refinement": "Analysis refinement",
  "run-ceo-synthesis": "CEO Synthesis",
  "run-work-decomposition": "Work decomposition",
  "plan-assignments": "Assignment planning",
  "execute-assignment-plan": "Specialist execution",
  "integrate-work-items": "Final integration",
  "run-result-review": "Result Review",
  "run-ceo-evaluation": "CEO Lifecycle Evaluation",
  "build-executive-report": "Executive Report",
};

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
  expectedStaffingPolicyDigest,
}: OrganizationInput) {
  const metrics = createExecutionMetrics();
  let confirmation: { binding: string; receipt: HumanConfirmation } | undefined;
  const take = (binding: string) => {
    const pending = confirmation;
    confirmation = undefined;
    return pending?.binding === binding ? pending.receipt : null;
  };
  const graph = createDevelopmentOrganizationGraph({
    phaseA: {
      expectedStaffingPolicyDigest,
      confirmDirection: (request) =>
        metrics.confirm(() => take(request.binding)),
    },
    phaseB: {
      resultReview: { sharePaths: sharePaths },
      finalReview: {
        confirm: (request) => metrics.confirm(() => take(request.binding)),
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
    const progress =
      typeof process.stdin.setRawMode === "function" ? spinner() : undefined;
    let running = false;
    try {
      for await (const [namespace, event] of stream) {
        observe(namespace, event);
        const label = namespace.length && progressStages[event.name];
        if (!label) continue;
        if ("input" in event) {
          if (!progress) continue;
          if (!running) progress.start(label);
          else progress.message(label);
          running = true;
          continue;
        }
        if (event.interrupts.length) continue;
        const statuses = Object.values(event.result ?? {}).flatMap((value) =>
          value &&
          typeof value === "object" &&
          "status" in value &&
          typeof value.status === "string" &&
          /^[a-z-]+$/.test(value.status)
            ? [value.status]
            : []
        );
        const message = `${label}: ${event.error ? "failed" : statuses.join(", ") || "returned"}`;
        if (running) progress?.stop(message, event.error ? 1 : 0);
        else log.step(message);
        running = false;
      }
    } finally {
      if (running) progress?.stop("Workflow paused or stopped.");
    }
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
    confirmation = { binding: action.binding, receipt: action.receipt };
    try {
      snapshot = await advance(new Command({ resume: action.action }));
    } finally {
      confirmation = undefined;
    }
    state = snapshot.values as DevelopmentOrganizationState;
  }
  return {
    status: "finished",
    state,
    outcome: state.outcome,
    metrics: metrics.snapshot(),
  } as const;
}
