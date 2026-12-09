import {
  isGraphInterrupt,
  type LangGraphRunnableConfig,
} from "@langchain/langgraph";
import {
  type createPhaseAGraph,
  failedPhaseA,
  type PhaseAState,
} from "../phase-a/index.js";
import type {
  OrganizationNodeInput,
  OrganizationNodeOutput,
} from "../data-flow.js";

export function createRunPhaseA(
  decision: ReturnType<typeof createPhaseAGraph>
) {
  return async (
    { goal, repositoryPath }: OrganizationNodeInput<"phase-a">,
    config?: LangGraphRunnableConfig
  ): Promise<OrganizationNodeOutput<"phase-a">> => {
    try {
      const result = await decision.invoke({
        goal: { ...goal, targetRepository: repositoryPath },
        repositoryPath,
      });
      return {
        phaseA: result.phaseOutcome ?? failedPhaseA(result),
        phaseAEndedAt: performance.now(),
      };
    } catch (error) {
      if (isGraphInterrupt(error)) throw error;
      const checkpoint =
        config && (await decision.getState(config).catch(() => undefined));
      return {
        phaseA: failedPhaseA(checkpoint?.values as PhaseAState | undefined),
        phaseAEndedAt: performance.now(),
      };
    }
  };
}
