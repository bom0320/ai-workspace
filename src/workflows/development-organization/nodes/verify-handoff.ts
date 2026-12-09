import { verifyPhaseBHandoff } from "@/application/governance/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import type {
  OrganizationNodeInput,
  OrganizationNodeOutput,
} from "../data-flow.js";

export function verifyHandoff({
  goal,
  repositoryPath,
  phaseA,
}: OrganizationNodeInput<"verify-handoff">): OrganizationNodeOutput<"verify-handoff"> {
  try {
    const handoff = phaseA?.completion;
    if (handoff?.status !== "completed")
      throw new Error("Missing joint approval.");
    const verified = verifyPhaseBHandoff(handoff);
    if (
      verified.snapshot.repositoryRoot === repositoryPath &&
      governanceDigest(verified.context.goal) ===
        governanceDigest({ ...goal, targetRepository: repositoryPath })
    )
      return { handoff, phaseBStartedAt: performance.now() };
  } catch {
    // Governance retains the source records for diagnosis.
  }
  return {
    termination: {
      stage: "verify-handoff",
      status: "blocked",
      reason:
        "Phase B requires a current joint approval for this Goal and repository.",
    },
  };
}
