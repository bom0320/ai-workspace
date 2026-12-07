import { governanceDigest } from "@/services/governance-records/index.js";
import { expect, it } from "vitest";
import { authorizedAssignmentReadExecutionSchema } from "../model/assignment-execution.js";
import { bindAssignmentReadExecution } from "../permit/bind-assignment-execution.js";
import { resolveAssignmentPredecessors } from "./resolve-assignment-predecessors.js";

it("blocks the whole decision when the predecessor's scope exceeds the recipient's", () => {
  const snapshot = { repositoryRoot: "/repository", commitSha: "approved" };
  const predecessor = {
    id: "review",
    repositoryAccessCeiling: "read",
    dependsOn: [],
  };
  const assignment = { id: "dependent", dependsOn: ["review"] };
  const request = {
    access: "read",
    readScopes: [{ kind: "file", path: "docs/public.md" }],
  };
  const context = {
    assignment,
    workItem: { dependsOn: [] },
    request,
    plan: { id: "plan", snapshot, assignments: [predecessor, assignment] },
    delegation: { id: "delegation" },
    entry: {
      assignmentExecutions: [
        {
          id: "invocation",
          delegationId: "delegation",
          claimedAt: "issued",
          request: {
            planId: "plan",
            assignmentId: "review",
            readScopes: [{ kind: "directory", path: "docs" }],
          },
          execution: { snapshot },
          result: {
            decision: {
              recommendation: "Information from another file",
              evidence: [],
            },
            digest: "result",
          },
        },
      ],
    },
  } as unknown as Parameters<typeof resolveAssignmentPredecessors>[0];
  expect(() => resolveAssignmentPredecessors(context)).toThrow(
    "dependency-scope"
  );
});

it("uses execution records for new Work Item dependencies and preserves the legacy digest for existing recipients", () => {
  const snapshot = { repositoryRoot: "/repo", commitSha: "approved" };
  const readScopes = [{ kind: "file" as const, path: "README.md" }];
  const request = {
    access: "read" as const,
    timeoutMs: 5000,
    assignmentId: "later",
    planId: "a".repeat(64),
    readScopes,
  };
  const preceding = {
    id: "read",
    delegationId: "delegation",
    claimedAt: "claimed",
    request: { ...request, assignmentId: "first" },
    execution: { snapshot },
    result: {
      decision: { recommendation: "Verified advice" },
      digest: "read-digest",
    },
  };
  const context = {
    snapshot,
    specialist: { id: "specialist" },
    policyBinding: "b".repeat(64),
    workItem: { id: "after", dependsOn: ["before"] },
    assignment: { id: "later", dependsOn: [] },
    request,
    plan: {
      id: request.planId,
      snapshot,
      selectedWorkItemIds: ["before", "after"],
      assignments: [
        {
          id: "first",
          workItemId: "before",
          repositoryAccessCeiling: "read",
          dependsOn: [],
        },
      ],
    },
    delegation: {
      id: "delegation",
      status: "active",
      grant: { expiresAt: "2030-01-01T00:00:00.000Z" },
    },
    decomposition: { workItems: [{ id: "before", dependsOn: [] }] },
    entry: { assignmentExecutions: [preceding] },
  };
  const resolve = (
    input: object,
    execution?: Parameters<typeof resolveAssignmentPredecessors>[1]
  ) =>
    resolveAssignmentPredecessors(
      input as Parameters<typeof resolveAssignmentPredecessors>[0],
      execution
    );
  const executionReferences = [
    { assignmentId: "first", invocationId: "read", digest: "read-digest" },
  ];
  const readResult = {
    assignmentId: "first",
    invocationId: "read",
    decision: preceding.result.decision,
    resultDigest: "read-digest",
    repositoryCommitSha: snapshot.commitSha,
  };
  const workItemDigest = governanceDigest({
    kind: "work-item-execution",
    workItemId: "before",
    references: executionReferences,
  });
  const current = resolve(context);
  expect(current.workItemPredecessorResults).toEqual([
    {
      workItemId: "before",
      digest: workItemDigest,
      assignmentResults: [{ ...readResult, status: "read-completed" }],
    },
  ]);
  expect(current.predecessorDigest).toBe(
    governanceDigest({
      assignmentPredecessorResults: [],
      workItemPredecessorResults: current.workItemPredecessorResults,
    })
  );

  const recordedExecution = {
    snapshot,
    predecessorDigest: "recorded",
  } as Parameters<typeof resolveAssignmentPredecessors>[1];
  const historicalExecutionReferences = resolve(context, {
    ...recordedExecution!,
    workItemPredecessorVersion: 1,
  });
  expect(historicalExecutionReferences.predecessorDigest).toBe(
    governanceDigest({
      predecessorResults: [],
      workItemPredecessorResults: [
        {
          workItemId: "before",
          digest: workItemDigest,
          executionReferences,
          results: [readResult],
        },
      ],
    })
  );
  const bind = (input: object) =>
    bindAssignmentReadExecution(
      input as Parameters<typeof bindAssignmentReadExecution>[0],
      request,
      "recipient"
    );
  const issued = bind(context);
  expect(issued.execution).toMatchObject({
    predecessorResultVersion: 2,
    predecessorDigest: current.predecessorDigest,
  });
  const priorFormats = [
    {
      predecessorResultVersion: undefined,
      predecessorDigest: historicalExecutionReferences.predecessorDigest,
    },
    {
      predecessorResultVersion: 1,
      predecessorDigest: current.predecessorDigest,
    },
    {
      predecessorResultVersion: 2,
      predecessorDigest: current.predecessorDigest,
    },
  ] as const;
  for (const format of priorFormats) {
    const execution = authorizedAssignmentReadExecutionSchema.parse({
      ...issued.execution,
      ...format,
    });
    const binding = governanceDigest({ request, execution });
    const rebound = bind({
      ...context,
      entry: {
        assignmentExecutions: [
          preceding,
          {
            id: "recipient",
            request,
            delegationId: "delegation",
            execution,
            binding,
          },
        ],
      },
    });
    expect(rebound).toEqual({ execution, binding });
  }
  expect(
    authorizedAssignmentReadExecutionSchema.safeParse({
      ...issued.execution,
      predecessorResultVersion: 3,
    }).success
  ).toBe(false);
  const restored = resolve(
    {
      ...context,
      entry: {
        assignmentExecutions: [preceding],
        workItemIntegrations: [
          {
            delegationId: "delegation",
            digest: "legacy-integration-digest",
            result: {
              planId: "a".repeat(64),
              workItemId: "before",
              status: "read-integrated",
            },
          },
        ],
      },
    },
    recordedExecution
  );
  expect(restored.workItemPredecessorResults).toEqual(
    current.workItemPredecessorResults
  );
  expect(restored.predecessorDigest).toBe(
    governanceDigest({
      predecessorResults: [],
      workItemPredecessorResults: [
        {
          workItemId: "before",
          digest: "legacy-integration-digest",
          results: [readResult],
        },
      ],
    })
  );
  expect(() =>
    resolve({
      ...context,
      entry: { assignmentExecutions: [{ ...preceding, result: undefined }] },
    })
  ).toThrow("dependency");
});
