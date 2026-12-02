import { expect, it } from "vitest";
import { resolveReadPredecessors } from "./resolve-assignment-execution.js";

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
  } as unknown as Parameters<typeof resolveReadPredecessors>[0];
  expect(() => resolveReadPredecessors(context)).toThrow("dependency");
});
