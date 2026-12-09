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
    [
      "Organization Outcome",
      `Goal: ${goal.objective}`,
      `Execution: ${outcome.termination.status} (${outcome.termination.stage})`,
      outcome.termination.reason,
      `Goal achievement: ${outcome.goalStatus}`,
      `Human acceptance: ${outcome.acceptance}`,
      `Elapsed time: ${outcome.elapsedMs.total} ms`,
      `Human reviews: ${metrics.human.reviews} (wait: ${metrics.human.waitMs} ms)`,
      phaseA &&
        `Phase A: ${phaseA.termination.status}; analysis decisions: ${phaseA.analysisDecisions ?? 0}`,
      phaseB &&
        `Phase B: ${phaseB.termination.status}; integration: ${phaseB.finalResult?.status ?? "unavailable"}`,
      ...(phaseB?.runtimeFailures ?? []).map(
        ({ assignmentId, stage, reason }) =>
          `Assignment ${assignmentId}: ${stage} (${reason})`
      ),
      report?.status === "reported" &&
        `Handover readiness: ${report.readiness}`,
      report?.status === "reported" &&
        report.evaluation.status === "evaluated" &&
        `CEO assessment: ${report.evaluation.summary}`,
      report?.status === "blocked" && `Reporting blocked: ${report.reason}`,
      ...Object.entries(metrics.stages).map(
        ([name, timing]) =>
          `${name}: ${timing.observedRuns} completed event(s), ${timing.elapsedMs} ms observed`
      ),
    ]
      .filter(Boolean)
      .join("\n")
  );
}
