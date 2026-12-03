import type { ApprovedDecision } from "../../approval/direction-review/model/approved-decision-record.js";
import type { ExecutionDelegation } from "../../approval/execution-delegation/model/execution-delegation.js";

export type ExecutionHandoffApproval = {
  decision: ApprovedDecision;
  executionDelegation: ExecutionDelegation;
};
