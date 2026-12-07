import type { CeoEvaluation } from "../../data-flow/output.js";
import type { CeoEvaluationContext } from "../../protocol/ceo-evaluation.js";

type Judgment = Omit<
  Extract<CeoEvaluation, { status: "evaluated" }>,
  "status" | "planId" | "reviewDigest"
>;

export function validateCeoEvaluation(
  judgment: Judgment,
  context: CeoEvaluationContext
) {
  const {
    resultReview: review,
    assignments,
    workItems,
    delegation,
    finalStatus,
  } = context;
  const { action, targets, references } = judgment;
  const fail = () => {
    throw new Error("Invalid CEO action, target or reference.");
  };
  if (
    action === "complete"
      ? !context.canComplete || targets.length > 0
      : action !== "escalate" && !targets.length
  )
    fail();

  const referenceKeys = new Set<string>();
  const evidence = references.map((ref) => {
    const key = JSON.stringify(ref);
    if (referenceKeys.has(key)) fail();
    referenceKeys.add(key);
    const source =
      ref.kind === "finding"
        ? review.findings.find(
            ({ requirementId }) => requirementId === ref.requirementId
          )
        : ref.kind === "observation"
          ? review.observations?.[ref.index]
          : review.sources.find(({ id }) => id === ref.sourceId);
    if (!source) throw new Error("Unknown Review reference.");
    return source;
  });
  const seenTargets = new Set<string>();
  const targetedWorkItems = new Set<string>();
  const wholeWorkItems = new Set<string>();
  for (const target of targets) {
    const key =
      target.kind === "work"
        ? JSON.stringify([target.workItemId, target.assignmentId])
        : target.kind;
    if (seenTargets.has(key)) fail();
    seenTargets.add(key);
    if (target.kind !== "work") {
      if (
        action === "reassign" ||
        (action === "rework" && target.kind === "result-review")
      )
        fail();
      if (target.kind === "integration") {
        const reported = evidence.some(
          (source) =>
            ("level" in source && source.level === "final") ||
            ("kind" in source && source.kind === "integration") ||
            ("origin" in source &&
              !source.assignmentId &&
              "failure" in source &&
              !!source.failure)
        );
        if (
          action === "rework" &&
          !evidence.some(
            (source) =>
              "origin" in source &&
              source.status === "failed" &&
              !source.assignmentId &&
              (source.level === "final" || !!source.workItemId)
          )
        )
          fail();
        if (
          !reported ||
          (action === "continue" &&
            (finalStatus ||
              assignments.some(({ status }) => status !== "completed")))
        )
          fail();
      } else if (
        !(review.failure || review.status === "undetermined") ||
        action === "rework" ||
        !evidence.some(
          (source) =>
            "kind" in source ||
            ("status" in source && source.status === "undetermined")
        )
      )
        fail();
      continue;
    }
    const item = workItems.find(({ id }) => id === target.workItemId);
    const members = assignments.filter(
      ({ workItemId, id }) =>
        workItemId === target.workItemId &&
        (!target.assignmentId || id === target.assignmentId)
    );
    if (!item || !members.length)
      throw new Error("Unknown Work Item or Assignment target.");
    if (
      wholeWorkItems.has(item.id) ||
      (!target.assignmentId && targetedWorkItems.has(item.id))
    )
      fail();
    targetedWorkItems.add(item.id);
    if (!target.assignmentId) wholeWorkItems.add(item.id);
    const relatedItems = new Set<string>();
    const visitItem = (id: string) => {
      if (relatedItems.has(id)) return;
      relatedItems.add(id);
      workItems.find((item) => item.id === id)?.dependsOn.forEach(visitItem);
    };
    visitItem(item.id);
    const relatedAssignments = new Set(members.map(({ id }) => id));
    const visitAssignment = (id: string) => {
      for (const dependency of assignments.find((member) => member.id === id)
        ?.dependsOn ?? [])
        if (!relatedAssignments.has(dependency)) {
          relatedAssignments.add(dependency);
          visitAssignment(dependency);
        }
    };
    members.forEach(({ id }) => visitAssignment(id));
    const related = evidence.filter(
      (source) =>
        source.workItemId &&
        relatedItems.has(source.workItemId) &&
        (!source.assignmentId ||
          relatedAssignments.has(source.assignmentId) ||
          source.workItemId !== item.id)
    );
    if (!related.length) fail();
    const unresolvedIssue = related.some(
      (source) =>
        "status" in source &&
        (source.status === "unsatisfied" ||
          source.status === "failed" ||
          source.status === "denied")
    );
    const ownIssue = related.some(
      (source) =>
        source.workItemId === item.id &&
        "status" in source &&
        (source.status === "unsatisfied" ||
          source.status === "failed" ||
          source.status === "denied")
    );
    const blockedDependency = related.some(
      (source) =>
        "origin" in source &&
        [
          "assignment-failed",
          "assignment-denied",
          "dependency-failed",
          "dependency-scope",
          "dependency-artifact",
          "dependency-authority",
        ].includes(source.reason ?? "")
    );
    if (action === "continue") {
      if (
        delegation.remainingExecutions === 0 ||
        unresolvedIssue ||
        blockedDependency ||
        !item.dependsOn.every((dependency) =>
          assignments
            .filter(({ workItemId }) => workItemId === dependency)
            .every(({ status }) => status === "completed")
        ) ||
        members.some(
          ({ status }) => status === "failed" || status === "in-progress"
        ) ||
        (target.assignmentId && members[0].status === "completed") ||
        !members.some(
          ({ status, dependsOn }) =>
            (status === "pending" || status === "prepared") &&
            dependsOn.every(
              (id) =>
                assignments.find((candidate) => candidate.id === id)?.status ===
                "completed"
            )
        )
      )
        fail();
    }
    if (action === "rework" || action === "reassign") {
      if (
        !ownIssue ||
        (action === "rework" &&
          !members.some(
            ({ status }) => status === "failed" || status === "completed"
          ))
      )
        fail();
    }
    if (
      action === "reassign" &&
      !related.some(
        (source) =>
          ("requirementId" in source &&
            source.assignmentId &&
            source.status === "unsatisfied") ||
          ("failure" in source &&
            [
              "unsupported",
              "dependency-scope",
              "dependency-authority",
            ].includes(source.failure ?? ""))
      )
    )
      fail();
  }
  if (
    action === "complete" &&
    !evidence.some(
      (source) => "status" in source && source.status === "satisfied"
    )
  )
    fail();
  if (action === "escalate") {
    const scopeOrBudgetBlock = evidence.some(
      (source) =>
        ("failure" in source &&
          [
            "authority",
            "dependency-scope",
            "dependency-authority",
            "budget",
          ].includes(source.failure ?? "")) ||
        ("origin" in source &&
          ["dependency-scope", "dependency-authority"].includes(
            source.reason ?? ""
          ))
    );
    const unresolvedApprovedConstraint = evidence.some(
      (source) =>
        "requirementId" in source &&
        (source.requirementId === "direction" ||
          source.requirementId.startsWith("constraint:")) &&
        source.status !== "satisfied"
    );
    const executionBudgetBlocked =
      delegation.remainingExecutions === 0 &&
      !targets.some(({ kind }) => kind === "result-review") &&
      assignments.some(({ status }) => status !== "completed");
    if (
      !scopeOrBudgetBlock &&
      !unresolvedApprovedConstraint &&
      !executionBudgetBlocked
    )
      fail();
  }
}
