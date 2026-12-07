import { type CollaborativeSpecialistContext } from "@/application/specialist/analysis/index.js";
import type { PathScope } from "@/contracts/repository/context-access-policy.js";
import { listRepositoryFilesAtCommit } from "@/infrastructure/git/index.js";
import {
  isContextPathAllowed,
  isInspectablePath,
} from "@/services/repository-inspection/index.js";
import {
  assertRepositoryMatchesSnapshot,
  loadSnapshotFiles,
} from "@/services/repository-snapshot/index.js";
import { AssignmentExecutionError } from "../model/assignment-execution.js";
import { type resolveAssignmentExecution } from "../context/resolve-assignment-execution.js";
import { resolveAssignmentPredecessors } from "../context/resolve-assignment-predecessors.js";

const maxFiles = 32;
const maxFileBytes = 16 * 1024;
const maxContextBytes = 64 * 1024;

export function loadAssignmentReadContext(
  resolved: ReturnType<typeof resolveAssignmentExecution>,
  scopes: PathScope[],
  remainingTime: () => number,
  selectedPaths?: readonly string[],
  previous?: CollaborativeSpecialistContext,
  executionBaseCommit?: string
): CollaborativeSpecialistContext {
  const {
    snapshot,
    context: { goal, decisions },
    synthesisProposal,
    workItem,
    assignment,
  } = resolved;
  const filesSnapshot = executionBaseCommit
    ? { ...snapshot, commitSha: executionBaseCommit }
    : snapshot;
  const {
    assignmentPredecessorResults,
    workItemPredecessorResults,
    transitiveWritePredecessorResults,
  } = resolveAssignmentPredecessors(resolved);
  if (scopes.some(({ path }) => !isInspectablePath(path)))
    throw new AssignmentExecutionError("authority");
  const entries = listRepositoryFilesAtCommit(
    snapshot.repositoryRoot,
    filesSnapshot.commitSha,
    { timeoutMs: remainingTime(), ignoreReplaceObjects: true }
  ).filter(({ path }) => isContextPathAllowed(path, { allowedScopes: scopes }));
  remainingTime();
  const files = entries.filter(
    ({ path, mode, size }) =>
      isInspectablePath(path) &&
      (mode === "100644" || mode === "100755") &&
      size !== null
  );
  if (
    scopes.some(
      (scope) =>
        !files.some(({ path }) =>
          isContextPathAllowed(path, { allowedScopes: [scope] })
        )
    )
  )
    throw new AssignmentExecutionError("authority");
  const priorPaths = previous?.files.map(({ path }) => path) ?? [];
  if (
    selectedPaths?.some(
      (path) =>
        priorPaths.includes(path) || !files.some((file) => file.path === path)
    )
  )
    throw new AssignmentExecutionError("validation");
  const selected = selectedPaths
    ? files.filter(({ path }) => selectedPaths.includes(path))
    : files;
  const cumulative = [...priorPaths, ...selected.map(({ path }) => path)];
  if (
    cumulative.length > maxFiles ||
    selected.some(({ size }) => size === null || size > maxFileBytes) ||
    selected.reduce((total, { size }) => total + (size ?? 0), 0) >
      maxContextBytes
  )
    throw new AssignmentExecutionError("validation");

  const context: CollaborativeSpecialistContext = previous
    ? { ...previous, files: [...previous.files] }
    : {
        goal,
        approvedDirection: synthesisProposal.direction.text,
        workItem: {
          id: workItem.id,
          objective: workItem.objective,
          deliverable: workItem.deliverable,
        },
        assignmentObjective: assignment.objective,
        assignmentDeliverable: assignment.deliverable,
        repositoryCommitSha: filesSnapshot.commitSha,
        assignmentPredecessorResults,
        ...(transitiveWritePredecessorResults && {
          transitiveWritePredecessorResults,
        }),
        ...(workItemPredecessorResults.length && {
          workItemPredecessorResults,
        }),
        repositoryFiles: files.map(({ path, size }) => ({
          path,
          size: size ?? 0,
        })),
        files: [],
      };
  context.files.push(
    ...selected.flatMap(({ path }) => {
      const timeoutMs = remainingTime();
      try {
        return loadSnapshotFiles(filesSnapshot, [path], {
          timeoutMs,
          ignoreReplaceObjects: true,
        });
      } catch {
        throw new AssignmentExecutionError("validation");
      }
    })
  );
  // Phase A references cannot expand the Claim or expose other file paths.
  const suppliedPaths = new Set(context.files.map(({ path }) => path));
  const analysisEvidence = (workItem.sources ?? []).flatMap((source) => {
    if (source.kind !== "evidence") return [];
    const evidence = decisions.find(
      ({ specialistId }) => specialistId === source.specialistId
    )?.evidence[source.index];
    if (!evidence || !suppliedPaths.has(evidence.path)) return [];
    if (executionBaseCommit) {
      try {
        const [original] = loadSnapshotFiles(snapshot, [evidence.path], {
          timeoutMs: remainingTime(),
          ignoreReplaceObjects: true,
        });
        if (
          original?.content !==
          context.files.find(({ path }) => path === evidence.path)?.content
        )
          return [];
      } catch {
        return [];
      }
    }
    const { path, lineStart, lineEnd } = evidence;
    return [{ path, lineStart, lineEnd }];
  });
  if (analysisEvidence.length) context.analysisEvidence = analysisEvidence;
  if (Buffer.byteLength(JSON.stringify(context), "utf8") > maxContextBytes)
    throw new AssignmentExecutionError("validation");
  assertRepositoryMatchesSnapshot(snapshot);
  remainingTime();
  return context;
}
