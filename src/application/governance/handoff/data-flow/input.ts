import type { ApprovedDecision } from "../../approval/direction-review/approved-decision-record.js";
import type { ExecutionDelegation } from "../../approval/execution-delegation/execution-delegation.js";

export type ExecutionHandoffApproval = {
  decision: ApprovedDecision;
  executionDelegation: ExecutionDelegation;
};
