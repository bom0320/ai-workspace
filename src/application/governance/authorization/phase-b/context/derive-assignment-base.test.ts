import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  fingerprintExecutionArtifacts,
  preserveExecutionChanges,
  writeExecutionResult,
} from "@/services/artifacts/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import type { AssignmentWriteRecord } from "../model/assignment-execution.js";
import { resolveAssignmentPredecessors } from "./resolve-assignment-predecessors.js";
import { deriveAssignmentBase } from "./derive-assignment-base.js";

let directory: string;
let root: string;
let commitSha: string;
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "derive-base-test-"));
  root = join(directory, "repository");
  mkdirSync(root);
  git("init", "--quiet");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  for (const path of ["a.txt", "b.txt"])
    writeFileSync(join(root, path), "original\n");
  git("add", ".");
  git("commit", "-qm", "Base");
  commitSha = git("rev-parse", "HEAD");
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function patchRecord(id: string, path: string): AssignmentWriteRecord {
  const artifactsDirectory = join(directory, id);
  mkdirSync(artifactsDirectory);
  const file = join(root, path);
  const original = readFileSync(file);
  try {
    writeFileSync(file, `${id}\n`);
    preserveExecutionChanges(root, artifactsDirectory, commitSha);
  } finally {
    writeFileSync(file, original);
  }
  writeExecutionResult(artifactsDirectory, {
    artifacts: { baseCommit: commitSha },
  });
  return {
    id,
    claimedAt: "claimed",
    request: { assignmentId: id },
    execution: {
      snapshot: { repositoryRoot: root, commitSha },
      writePaths: [path],
    },
    result: {
      passed: true,
      digest: id,
      artifacts: fingerprintExecutionArtifacts(artifactsDirectory),
    },
  } as AssignmentWriteRecord;
}

it("replays independent sources deterministically and retains the derived commit without editing C0", () => {
  const snapshot = { repositoryRoot: root, commitSha };
  const records = [
    patchRecord("first", "a.txt"),
    patchRecord("second", "b.txt"),
  ];
  const worktrees = git("worktree", "list", "--porcelain");
  const branch = git("symbolic-ref", "HEAD");
  const index = readFileSync(join(root, ".git", "index"));
  const replay = () =>
    deriveAssignmentBase(snapshot, records, Date.now() + 10000)!;
  const derived = replay();
  expect(replay()).toEqual(derived);
  expect(git("show", `${derived.commitSha}:a.txt`)).toBe("first");
  expect(git("show", `${derived.commitSha}:b.txt`)).toBe("second");
  expect(
    git("rev-parse", `refs/ai-workspace/execution-bases/${derived.commitSha}`)
  ).toBe(derived.commitSha);
  expect(git("rev-parse", "HEAD")).toBe(commitSha);
  expect(git("symbolic-ref", "HEAD")).toBe(branch);
  expect(readFileSync(join(root, ".git", "index"))).toEqual(index);
  expect(git("status", "--porcelain")).toBe("");
  expect(git("worktree", "list", "--porcelain")).toBe(worktrees);
});

it("rejects conflicting sources, missing ancestry, and tampered base metadata", () => {
  const snapshot = { repositoryRoot: root, commitSha };
  const first = patchRecord("first", "a.txt");
  const second = patchRecord("second", "a.txt");
  const replay = (...records: AssignmentWriteRecord[]) =>
    deriveAssignmentBase(snapshot, records, Date.now() + 10000);
  const worktrees = git("worktree", "list", "--porcelain");
  expect(() => replay(first, second)).toThrow(
    /Assignment second.*Earlier changes.*a\.txt.*first/
  );
  expect(git("worktree", "list", "--porcelain")).toBe(worktrees);
  expect(git("for-each-ref", "refs/ai-workspace")).toBe("");
  second.execution.executionBase = {
    commitSha,
    sources: [{ invocationId: "missing", resultDigest: "missing" }],
  };
  expect(() => replay(second)).toThrow("missing from the replay");
  writeFileSync(
    join(first.result!.artifacts!.directory, "base-commit.txt"),
    "modified\n"
  );
  expect(() => replay(first)).toThrow("does not match its binding");
  writeFileSync(
    join(first.result!.artifacts!.directory, "base-commit.txt"),
    `${commitSha}\n`
  );
  second.execution.executionBase = {
    commitSha,
    sources: [{ invocationId: "first", resultDigest: "first" }],
  };
  expect(() => replay(first, second)).toThrow(
    "does not match its source closure"
  );
  expect(() => replay(first, first)).toThrow("Duplicate predecessor");
});

it("includes a shared Write ancestor once when two Read dependencies converge", () => {
  const snapshot = { repositoryRoot: root, commitSha };
  const readScopes = [{ kind: "file", path: "a.txt" }];
  const ancestor = patchRecord("ancestor", "a.txt");
  const planId = "plan";
  const delegationId = "delegation";
  const subject = { planId, delegationId };
  ancestor.kind = "write";
  ancestor.request.planId = planId;
  ancestor.delegationId = delegationId;
  ancestor.execution.preparedInvocationId = "prepared";
  const assignment = (
    id: string,
    dependsOn: string[],
    repositoryAccessCeiling = "read"
  ) => ({
    id,
    dependsOn,
    repositoryAccessCeiling,
    workItemId: "work",
  });
  const read = (id: string, result: object, invocationId = id) => ({
    ...subject,
    id: invocationId,
    claimedAt: "claimed",
    execution: { snapshot },
    request: { planId, assignmentId: id, readScopes },
    result,
  });
  const decision = {
    recommendation: "Review",
    evidence: [],
    risks: [],
    uncertainty: [],
  };
  const context = {
    snapshot,
    assignment: assignment("later", ["left", "right"]),
    workItem: { dependsOn: [] },
    request: { access: "read", readScopes },
    delegation: { id: delegationId },
    plan: {
      id: planId,
      snapshot,
      assignments: [
        assignment("ancestor", [], "write"),
        assignment("left", ["bridge"]),
        assignment("bridge", ["ancestor"]),
        assignment("right", ["ancestor"]),
      ],
    },
    entry: {
      assignmentExecutions: [
        ancestor,
        read("ancestor", { task: {}, digest: "prepared" }, "prepared"),
        read("left", { decision, digest: "left" }),
        read("bridge", { decision, digest: "bridge" }),
        read("right", { decision, digest: "right" }),
      ],
    },
  } as unknown as Parameters<typeof resolveAssignmentPredecessors>[0];
  const result = resolveAssignmentPredecessors(context);
  expect(result.assignmentPredecessorResults).toMatchObject([
    {
      assignmentId: "left",
      status: "read-completed",
      dependencyKind: "direct",
    },
    {
      assignmentId: "right",
      status: "read-completed",
      dependencyKind: "direct",
    },
    {
      assignmentId: "ancestor",
      status: "write-completed",
      dependencyKind: "transitive",
    },
  ]);
  expect(result.writePredecessorRecords.map(({ id }) => id)).toEqual([
    "ancestor",
  ]);
  const [left, right, inheritedWrite] = result.assignmentPredecessorResults.map(
    ({ dependencyKind, ...execution }) => execution
  );
  const versionOne = resolveAssignmentPredecessors(context, {
    predecessorResultVersion: 1,
  } as NonNullable<Parameters<typeof resolveAssignmentPredecessors>[1]>);
  expect(versionOne.predecessorDigest).toBe(
    governanceDigest({
      assignmentPredecessorResults: [left, right],
      workItemPredecessorResults: [],
      transitiveWritePredecessorResults: [inheritedWrite],
    })
  );
  expect(versionOne.assignmentPredecessorResults).toEqual(
    result.assignmentPredecessorResults
  );
  expect(result.predecessorDigest).toBe(
    governanceDigest({
      assignmentPredecessorResults: result.assignmentPredecessorResults,
      workItemPredecessorResults: [],
    })
  );

  const directWrite = resolveAssignmentPredecessors({
    ...context,
    assignment: {
      ...context.assignment,
      dependsOn: ["left", "right", "ancestor"],
    },
  });
  expect(directWrite.assignmentPredecessorResults).toMatchObject([
    { assignmentId: "left", dependencyKind: "direct" },
    { assignmentId: "right", dependencyKind: "direct" },
    { assignmentId: "ancestor", dependencyKind: "direct" },
  ]);
  const mixedContext = {
    ...context,
    assignment: { ...context.assignment, workItemId: "next", dependsOn: [] },
    workItem: { ...context.workItem, id: "next", dependsOn: ["work"] },
    plan: { ...context.plan, selectedWorkItemIds: ["work"] },
    decomposition: { workItems: [{ id: "work", dependsOn: [] }] },
  } as unknown as Parameters<typeof resolveAssignmentPredecessors>[0];
  const mixed = resolveAssignmentPredecessors(mixedContext);
  expect(mixed.workItemPredecessorResults[0]?.assignmentResults).toMatchObject([
    { assignmentId: "ancestor", status: "write-completed" },
    { assignmentId: "left", status: "read-completed" },
    { assignmentId: "bridge", status: "read-completed" },
    { assignmentId: "right", status: "read-completed" },
  ]);
  expect(mixed.assignmentPredecessorResults).toEqual([]);
  expect(
    mixed.workItemPredecessorResults[0]?.assignmentResults.every(
      (execution) => !("dependencyKind" in execution)
    )
  ).toBe(true);
  const bothRelations = resolveAssignmentPredecessors({
    ...mixedContext,
    assignment: { ...mixedContext.assignment, dependsOn: ["ancestor"] },
  });
  expect(bothRelations.assignmentPredecessorResults).toMatchObject([
    { assignmentId: "ancestor", dependencyKind: "direct" },
  ]);
  expect(bothRelations.workItemPredecessorResults).toEqual(
    mixed.workItemPredecessorResults
  );
  expect(mixed.writePredecessorRecords.map(({ id }) => id)).toEqual([
    "ancestor",
  ]);
  expect(() =>
    resolveAssignmentPredecessors({
      ...mixedContext,
      entry: {
        ...mixedContext.entry,
        assignmentExecutions: [
          ...mixedContext.entry.assignmentExecutions!,
          ancestor,
        ],
      },
    })
  ).toThrow("dependency");
  expect(() =>
    resolveAssignmentPredecessors({
      ...mixedContext,
      entry: {
        ...mixedContext.entry,
        assignmentExecutions: mixedContext.entry.assignmentExecutions!.filter(
          ({ id }) => id !== ancestor.id
        ),
      },
    })
  ).toThrow("dependency");
  const base = deriveAssignmentBase(
    snapshot,
    result.writePredecessorRecords,
    Date.now() + 10000
  )!;
  expect(git("show", `${base.commitSha}:a.txt`)).toBe("ancestor");
  writeFileSync(
    join(ancestor.result!.artifacts!.directory, "changes.patch"),
    "tampered"
  );
  expect(() => resolveAssignmentPredecessors(mixedContext)).toThrow(
    "dependency-artifact"
  );
});
