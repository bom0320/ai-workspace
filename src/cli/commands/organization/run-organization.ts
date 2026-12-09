import { intro, log, outro } from "@clack/prompts";
import { collectGoalSubmission } from "../../prompts/goal/goal-submission.js";
import { sanitizeTerminalText } from "@/infrastructure/terminal/index.js";
import { formatOrganizationResult } from "../../presenters/organization/organization-result.js";
import { runFinalResultDelivery } from "../delivery/index.js";
import { executeOrganization } from "./execute-organization.js";
import {
  organizationUsage,
  parseOrganizationOptions,
  readOrganizationInput,
} from "./organization-input.js";

export async function runOrganization(args: string[]): Promise<number> {
  try {
    const options = parseOrganizationOptions(args);
    if (options.help) {
      console.log(organizationUsage);
      return 0;
    }
    if (args.length && (!options.repo || !options.goal?.trim())) {
      console.error(organizationUsage);
      return 1;
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      console.error(
        "Organization execution requires an interactive terminal for Human reviews."
      );
      return 1;
    }
    intro("AI Workspace · Development Organization");
    const submission = await collectGoalSubmission(
      args.length ? readOrganizationInput(options) : {}
    );
    if (!submission) {
      outro("Goal submission cancelled.");
      return 2;
    }
    log.success("Organization initialized. Phase A uses read-only analysis.");
    const result = await executeOrganization(submission);
    if (result.status === "unavailable-review") {
      console.error(
        "Organization stopped at an unsupported or unavailable review."
      );
      return 1;
    }
    if (result.status === "cancelled") {
      console.log(
        `Organization stopped at ${result.review} without a Human action.`
      );
      return 2;
    }
    const { state, outcome, metrics } = result;
    console.log(formatOrganizationResult(state, outcome, metrics));
    outro("Organization closed.");
    if (options.deliver && outcome.acceptance === "accepted") {
      const delivery = await runFinalResultDelivery({
        finalReviewInput: state.phaseB?.finalReviewInput,
        finalReviewResult: state.phaseB?.finalReviewResult,
      });
      console.log(
        sanitizeTerminalText(
          [
            `Delivery: ${delivery.eligibility}`,
            ...(["apply", "commit", "push"] as const).flatMap((name) => {
              const stage = delivery[name];
              return stage
                ? [
                    `${name}: ${stage.status}${"reason" in stage ? ` (${stage.reason})` : ""}`,
                  ]
                : [];
            }),
          ].join("\n")
        )
      );
      if (
        [delivery.apply, delivery.commit, delivery.push].some(
          (stage) => stage?.status === "failed" || stage?.status === "blocked"
        )
      )
        return 1;
    }
    return outcome.termination.status === "finished" &&
      outcome.goalStatus === "satisfied"
      ? 0
      : 2;
  } catch (error) {
    if (error instanceof Error)
      console.error(sanitizeTerminalText(error.message));
    console.error(`Organization could not run. ${organizationUsage}`);
    return 1;
  }
}
