import type { ExecutionBase } from "../../../../../model/execution-base.js";
import { assertRepositoryMatchesSnapshot } from "@/services/repository-snapshot/index.js";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  applyWorkspacePatch,
  assertGovernedGitConfiguration,
  createExecutionWorkspace,
  removeExecutionWorkspace,
  retainExecutionCommit,
} from "@/infrastructure/git/index.js";
import { checkScope } from "@/services/scope/index.js";
import type { RepositorySnapshot } from "@/contracts/repository/snapshot.js";
import type { AssignmentWriteRecord } from "../../../../../model/assignment-execution.js";

export function readWriteArtifact(record: AssignmentWriteRecord) {
  const artifacts = record.result?.artifacts;
  if (!record.claimedAt || !record.result?.passed || !artifacts?.patchDigest)
    throw new Error("Missing claimed predecessor patch.");
  const read = (name: string) => {
    const path = join(artifacts.directory, name);
    if (!lstatSync(path).isFile())
      throw new Error("Invalid predecessor artifact.");
    return readFileSync(path);
  };
  const patch = read("changes.patch");
  const report = read("result.json");
  const base =
    record.execution.executionBase?.commitSha ??
    record.execution.snapshot.commitSha;
  const sha = (value: Buffer) =>
    createHash("sha256").update(value).digest("hex");
  if (
    sha(patch) !== artifacts.patchDigest ||
    sha(report) !== artifacts.resultDigest ||
    read("base-commit.txt").toString("utf8") !== `${base}\n` ||
    JSON.parse(report.toString("utf8")).artifacts?.baseCommit !== base
  )
    throw new Error("Predecessor artifact does not match its binding.");
  return { patch, report: JSON.parse(report.toString("utf8")) };
}

export function deriveAssignmentBase(
  snapshot: RepositorySnapshot,
  records: readonly AssignmentWriteRecord[],
  deadline: number
) {
  if (!records.length) return undefined;
  const remaining = () => {
    const ms = deadline - Date.now();
    if (ms < 1) throw new Error("Execution base deadline expired.");
    return ms;
  };
  if (
    Object.keys(process.env).some((key) =>
      /^GIT_(?:DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|REPLACE_REF_BASE)$/.test(
        key
      )
    )
  )
    throw new Error("Derivation requires an isolated Git environment.");
  assertGovernedGitConfiguration(snapshot.repositoryRoot, remaining());
  return replayAssignmentBase(snapshot, records, remaining, true);
}

function replayAssignmentBase(
  snapshot: RepositorySnapshot,
  records: readonly AssignmentWriteRecord[],
  remaining: () => number,
  verifyBases: boolean
): ExecutionBase {
  const workspace = createExecutionWorkspace(
    snapshot.repositoryRoot,
    snapshot.commitSha,
    remaining()
  );
  try {
    const sources: { invocationId: string; resultDigest: string }[] = [];
    const changedSources = new Map<string, string[]>();
    const earlierRecords = new Map<string, AssignmentWriteRecord>();
    const verifiedBases = new Map<string, string>();
    for (const record of records) {
      if (earlierRecords.has(record.id))
        throw new Error("Duplicate predecessor in replay.");
      const base = record.execution.executionBase;
      if (base) {
        const closure = base.sources.map(({ invocationId, resultDigest }) => {
          const prior = earlierRecords.get(invocationId);
          if (!prior || prior.result?.digest !== resultDigest)
            throw new Error(
              "Predecessor patch base is missing from the replay."
            );
          return prior;
        });
        if (verifyBases) {
          const key = JSON.stringify(base.sources);
          let reconstructed = verifiedBases.get(key);
          if (!reconstructed) {
            reconstructed = replayAssignmentBase(
              snapshot,
              closure,
              remaining,
              false
            ).commitSha;
            verifiedBases.set(key, reconstructed);
          }
          if (reconstructed !== base.commitSha)
            throw new Error(
              "Predecessor patch base does not match its source closure."
            );
        }
      }
      const { patch } = readWriteArtifact(record);
      let changed: string[];
      try {
        changed = applyWorkspacePatch(workspace, patch, remaining);
      } catch (error) {
        const details =
          error &&
          typeof error === "object" &&
          "stderr" in error &&
          Buffer.isBuffer(error.stderr)
            ? error.stderr.toString("utf8").trim()
            : "";
        const overlaps = record.execution.writePaths.flatMap((path) => {
          const prior = changedSources.get(path);
          return prior?.length ? [`${path} (${prior.join(", ")})`] : [];
        });
        throw new Error(
          [
            `Patch from Assignment ${record.request.assignmentId}, Invocation ${record.id} (${record.result!.digest}) failed.`,
            overlaps.length
              ? `Earlier changes within its allowed paths: ${overlaps.join("; ")}.`
              : "",
            details,
          ]
            .filter(Boolean)
            .join(" ")
            .slice(0, 1800),
          { cause: error }
        );
      }
      if (
        !changed.length ||
        !checkScope(changed, record.execution.writePaths, []).passed
      )
        throw new Error("Predecessor patch exceeds its authorized scope.");
      for (const path of changed)
        changedSources.set(path, [
          ...(changedSources.get(path) ?? []),
          record.id,
        ]);
      earlierRecords.set(record.id, record);
      sources.push({
        invocationId: record.id,
        resultDigest: record.result!.digest,
      });
    }
    assertRepositoryMatchesSnapshot(snapshot);
    const commitSha = retainExecutionCommit(
      workspace,
      snapshot.commitSha,
      remaining
    );
    return { commitSha, sources };
  } finally {
    removeExecutionWorkspace(snapshot.repositoryRoot, workspace);
  }
}
