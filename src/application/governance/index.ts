export type { ExecutionHandoffApproval } from "./handoff/data-flow/input.js";
export type { VerifiedPhaseBContext } from "./handoff/data-flow/output.js";
export {
  approvedOperatingScopeSchema,
  authorizedSpecialistInvocationSchema,
  type ApprovedAssignment,
  type ApprovedOperatingScope,
  type AuthorizedSpecialistInvocation,
} from "./authorization/phase-a/model/authority.js";
export {
  invokeSpecialistRequestSchema,
  type InvokeSpecialistRequest,
} from "./authorization/phase-a/data-flow/input.js";
export {
  authorityVerdictSchema,
  type AuthorityVerdict,
} from "./authorization/phase-a/data-flow/output.js";

export {
  invocationEvaluationContextSchema,
  invocationEligibilitySchema,
  type InvocationEvaluationContext,
  type InvocationEligibility,
} from "./authorization/phase-a/model/authority.js";
export { requireCurrentSystemPolicy } from "./policy/repository/staffing/repository-staffing-policy.js";
export { configureStaffingSystemPolicy } from "./policy/repository/staffing/configure-staffing-policy.js";
export { getStaffingSystemPolicy } from "./policy/repository/staffing/get-staffing-policy.js";
export { type StaffingSystemPolicyResult } from "./policy/repository/staffing/data-flow/output.js";
export { configureExecutionSystemPolicy } from "./policy/repository/execution/configure-execution-policy.js";
export {
  executionSystemPolicySchema,
  type ExecutionSystemPolicy,
} from "./policy/repository/execution/repository-execution-policy.js";
export {
  verifyExecutionHandoff,
  verifyPhaseBHandoff,
} from "./handoff/verify-execution-handoff.js";
export * from "./approval/index.js";
export * from "./authorization/index.js";
export { getAssignmentPlanContext } from "./records/assignment-plans/prepare-assignment-context.js";
export {
  AssignmentRegistrationError,
  getPreparedAssignmentPlan,
  registerAssignmentPlan,
} from "./records/assignment-plans/assignment-plan-records.js";

export {
  AssignmentExecutionError,
  assignmentExecutionRequestSchema,
  assignmentExecutionFailureStageSchema,
  authorizedAssignmentExecutionSchema,
  type AssignmentExecutionRequest,
  type AuthorizedAssignmentExecution,
} from "./authorization/phase-b/model/assignment-execution.js";
export { reserveAssignmentExecution } from "./authorization/phase-b/permit/reserve-assignment-execution.js";
export { claimAssignmentExecution } from "./authorization/phase-b/permit/claim-assignment-execution.js";
export {
  consumeAssignmentReadContext,
  type AssignmentReadSession,
} from "./authorization/phase-b/read-session/consume-assignment-read-context.js";
export {
  consumeAssignmentWriteExecution,
  takeAssignmentTaskExecution,
} from "./authorization/phase-b/write-execution/consume-assignment-write-execution.js";
export {
  recordAssignmentFailure,
  getAssignmentExecutionResults,
} from "./records/assignment-execution-results.js";

export {
  getRecordedWorkItemIntegrations,
  getIntegratedAssignmentSources,
} from "./records/work-items/work-item-integration-records.js";
export type { WorkItemResult } from "./records/work-items/model/work-item-integration.js";

export {
  hasShareableAssignmentPredecessors,
  getWorkItemExecutionBase,
} from "./authorization/phase-b/context/resolve-assignment-predecessors.js";

export type {
  IntegrationPatchSource,
  IntegrationPathOverlap,
} from "./records/work-items/model/work-item-integration.js";
export {
  prepareResultReviewContext,
  ResultReviewArtifactError,
} from "./records/result-review/prepare-result-review-context.js";
export { finalResultSchema } from "./records/final-results/model/final-result-record.js";
export type {
  FinalResult,
  WorkItemResultReference,
} from "./records/final-results/model/final-result-record.js";
export {
  prepareCeoEvaluationContext,
  prepareExecutiveReportContext,
  CeoEvaluationContextError,
} from "./records/ceo-evaluation/prepare-ceo-evaluation-context.js";
export { initializeOrganization } from "./policy/initialization/initialize-organization.js";
