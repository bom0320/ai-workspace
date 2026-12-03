import type { ApprovedDecision } from "../../direction-review/model/approved-decision-record.js";
import type {
  ExecutionDelegation,
  ExecutionDelegationRequest,
} from "../model/execution-delegation.js";
import type { RepositorySnapshot } from "@/contracts/repository/snapshot.js";

export type ExecutionDelegationApprovalResult =
  | {
      status: "confirmation-required";
      binding: string;
      decision: ApprovedDecision;
      snapshot: RepositorySnapshot;
      grant: ExecutionDelegationRequest;
      workerModeNotice?: string;
    }
  | { status: "approved"; executionDelegation: ExecutionDelegation }
  | { status: "denied"; reason: string };
