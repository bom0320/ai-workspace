import { expect, it } from "vitest";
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
  expect(() => resolveAssignmentPredecessors(context)).toThrow("dependency");
});

it("uses execution records for new Work Item dependencies and preserves the legacy digest for existing recipients", () => {
  const snapshot = { repositoryRoot: "/repo", commitSha: "approved" };
  const readScopes = [{ kind: "file" as const, path: "README.md" }];
  const request = {
    access: "read",
    assignmentId: "later",
    planId: "plan",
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
    workItem: { id: "after", dependsOn: ["before"] },
    assignment: { id: "later", dependsOn: [] },
    request,
    plan: {
      id: "plan",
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
    delegation: { id: "delegation" },
    decomposition: { workItems: [{ id: "before", dependsOn: [] }] },
    entry: { assignmentExecutions: [preceding] },
  };
  const resolve = (input: object) =>
    resolveAssignmentPredecessors(
      input as Parameters<typeof resolveAssignmentPredecessors>[0]
    );
  const result = resolve(context).workItemPredecessorResults[0]!;
  expect(result).toMatchObject({
    executionReferences: [
      { assignmentId: "first", invocationId: "read", digest: "read-digest" },
    ],
    results: [{ decision: { recommendation: "Verified advice" } }],
  });
  const recipient = {
    ...preceding,
    id: "recipient",
    request,
    execution: { snapshot, predecessorDigest: "recorded" },
  };
  const restored = resolve({
    ...context,
    entry: {
      assignmentExecutions: [preceding, recipient],
      workItemIntegrations: [
        {
          delegationId: "delegation",
          digest: "legacy-integration-digest",
          result: {
            planId: "plan",
            workItemId: "before",
            status: "read-integrated",
          },
        },
      ],
    },
  }).workItemPredecessorResults[0]!;
  expect(restored.digest).toBe("legacy-integration-digest");
  expect(restored).not.toHaveProperty("executionReferences");
  expect(() =>
    resolve({
      ...context,
      entry: { assignmentExecutions: [{ ...preceding, result: undefined }] },
    })
  ).toThrow("dependency");
});
