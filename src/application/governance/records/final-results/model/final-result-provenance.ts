import { orderByDependencies } from "@/contracts/shared/order-by-dependencies.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import type { RepositoryGovernance } from "../../ledger/ledger.js";
import type { FinalResultRecord } from "./final-result-record.js";

const same = (a: unknown, b: unknown) =>
  governanceDigest(a ?? null) === governanceDigest(b ?? null);

export function hasValidFinalResultRecord(
  entry: RepositoryGovernance,
  record: FinalResultRecord
): boolean {
  const { digest, ...subject } = record;
  const { result, delegationId, approvalBinding } = subject;
  const plan = entry.assignmentPlans?.find(({ id }) => id === result.planId);
  const decomposition = entry.executionDecompositions?.find(
    ({ binding }) => binding === plan?.decompositionBinding
  );
  const delegation = entry.executionDelegations?.find(
    ({ id }) => id === delegationId
  );
  const approval = entry.approvedDecisions?.find(
    ({ id }) => id === delegation?.approvedDecisionId
  );
  if (
    !plan ||
    !decomposition ||
    !delegation ||
    !approval ||
    approval.id !== decomposition.approvedDecisionId ||
    approvalBinding !== governanceDigest(approval) ||
    approvalBinding !== decomposition.approvalBinding ||
    !same(plan.snapshot, result.snapshot) ||
    digest !== governanceDigest(subject)
  )
    return false;
  const workItems = decomposition.workItems.filter(({ id }) =>
    plan.selectedWorkItemIds.includes(id)
  );
  const byId = new Map(workItems.map((item) => [item.id, item]));
  let ordered: string[];
  try {
    ordered = orderByDependencies(
      plan.selectedWorkItemIds,
      (id) => id,
      (id) => byId.get(id)!.dependsOn
    );
  } catch {
    return false;
  }
  const sources = ordered.map((workItemId) =>
    entry.workItemIntegrations?.find(
      (item) =>
        item.delegationId === delegationId &&
        item.approvalBinding === approvalBinding &&
        item.result.planId === plan.id &&
        item.result.workItemId === workItemId
    )
  );
  if (
    sources.length !== result.workItemResults.length ||
    sources.some((item, index) => {
      const ref = result.workItemResults[index];
      return (
        !item ||
        ref.workItemId !== item.result.workItemId ||
        ref.digest !== item.digest ||
        ref.status !== item.result.status
      );
    })
  )
    return false;
  const writes = sources.flatMap((item) =>
    item?.result.status === "write-integrated" ? [item.result] : []
  );
  if (result.status === "read-integrated") return writes.length === 0;
  const paths = new Set(writes.flatMap(({ changedPaths }) => changedPaths));
  return (
    writes.length > 0 &&
    new Set(result.changedPaths).size === result.changedPaths.length &&
    result.changedPaths.every((path) => paths.has(path)) &&
    (result.pathOverlaps ?? []).every(({ path, sources }) =>
      sources.every(
        (source) =>
          !source.assignmentId &&
          writes.some(
            (item) =>
              item.workItemId === source.workItemId &&
              item.changedPaths.includes(path)
          ) &&
          result.workItemResults.some(
            (ref) =>
              ref.workItemId === source.workItemId &&
              ref.digest === source.digest
          )
      )
    )
  );
}
