import {
  isGraphInterrupt,
  type LangGraphRunnableConfig,
} from "@langchain/langgraph";
import {
  type createPhaseBGraph,
  failedPhaseB,
  type PhaseBState,
} from "../phase-b/index.js";
import type {
  OrganizationNodeInput,
  OrganizationNodeOutput,
} from "../data-flow.js";

export function createRunPhaseB(
  execution: ReturnType<typeof createPhaseBGraph>
) {
  return async (
    { handoff }: OrganizationNodeInput<"phase-b">,
    config?: LangGraphRunnableConfig
  ): Promise<OrganizationNodeOutput<"phase-b">> => {
    if (!handoff) return { phaseB: failedPhaseB() };
    try {
      const result = await execution.invoke({ handoff });
      return { phaseB: result.phaseOutcome ?? failedPhaseB(result) };
    } catch (error) {
      if (isGraphInterrupt(error)) throw error;
      const checkpoint =
        config && (await execution.getState(config).catch(() => undefined));
      return {
        phaseB: failedPhaseB(checkpoint?.values as PhaseBState | undefined),
      };
    }
  };
}
