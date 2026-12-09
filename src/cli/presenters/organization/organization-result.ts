import type {
  DevelopmentOrganizationState,
  OrganizationOutcome,
} from "@/workflows/development-organization/index.js";
import type { ExecutionMetrics } from "../../commands/organization/execution-metrics.js";
import { sanitizeTerminalText } from "@/infrastructure/terminal/index.js";

export function formatOrganizationResult(
  { goal, phaseA, phaseB }: DevelopmentOrganizationState,
  outcome: OrganizationOutcome,
  metrics: ExecutionMetrics
) {
  const report = phaseB?.executiveReport;
  return sanitizeTerminalText(
    JSON.stringify(
      {
        goal,
        outcome,
        phases: {
          phaseA: phaseA && {
            staffingRounds: phaseA.staffingRounds,
            analysisDecisions: phaseA.analysisDecisions,
            assessment: phaseA.assessment,
            direction: phaseA.direction,
          },
          phaseB: phaseB && {
            handoff: phaseB.handoff,
            execution: phaseB.execution,
            integration: phaseB.finalResult?.status,
            review: phaseB.review,
            readiness:
              report?.status === "reported" ? report.readiness : undefined,
          },
        },
        ...metrics,
        ...(report?.status === "reported" && { executiveReport: report }),
      },
      null,
      2
    )
  );
}
