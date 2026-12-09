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
    if (!options.repo || !options.goal?.trim()) {
      console.error(organizationUsage);
      return 1;
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      console.error(
        "Organization execution requires an interactive terminal for Human reviews."
      );
      return 1;
    }
    const result = await executeOrganization(readOrganizationInput(options));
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
    if (options.deliver && outcome.acceptance === "accepted") {
      const delivery = await runFinalResultDelivery({
        finalReviewInput: state.phaseB?.finalReviewInput,
        finalReviewResult: state.phaseB?.finalReviewResult,
      });
      console.log(sanitizeTerminalText(JSON.stringify({ delivery }, null, 2)));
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
  } catch {
    console.error(`Organization could not run. ${organizationUsage}`);
    return 1;
  }
}
