import type { ExecutionAssignment } from "@/contracts/management/execution-assignment.js";
import type { WorkItem } from "@/contracts/management/work-item.js";
import type { PathScope } from "@/contracts/repository/context-access-policy.js";
import { isInspectablePath } from "@/services/repository-inspection/index.js";
import {
  executionBoundsSchema,
  isExecutionScopeContained,
  scopedExecutionBoundsSchema,
} from "../../policy/repository/execution/repository-execution-policy.js";
import type { getAssignmentPlanContext } from "./prepare-assignment-context.js";

type Decisions = ReturnType<
  typeof getAssignmentPlanContext
>["analysis"]["decisions"];

export function validateAssignmentContextRequest(
  request: NonNullable<ExecutionAssignment["contextRequest"]>,
  readScopes: PathScope[]
) {
  if (
    !scopedExecutionBoundsSchema.shape.readScopes.safeParse(request.readScopes)
      .success ||
    !executionBoundsSchema.shape.readPaths.safeParse(request.initialReadPaths)
      .success ||
    !isExecutionScopeContained(
      { readScopes: request.readScopes, writeScopes: [] },
      { readScopes, writeScopes: [] }
    ) ||
    !isExecutionScopeContained(
      {
        readScopes: request.initialReadPaths.map((path) => ({
          kind: "file",
          path,
        })),
        writeScopes: [],
      },
      { readScopes: request.readScopes, writeScopes: [] }
    )
  )
    throw new Error(
      "Assignment Context request exceeds approved read scopes or contains invalid paths."
    );
}

// Derive an evidence-based projection for candidates without a request and for
// historical Plans. Historical assignments stay unchanged.
export function deriveAssignmentContextRequest(
  assignment: ExecutionAssignment,
  item: WorkItem,
  decisions: Decisions,
  readScopes: PathScope[]
): ExecutionAssignment["contextRequest"] {
  const allowed = (path: string) =>
    isInspectablePath(path) &&
    isExecutionScopeContained(
      { readScopes: [{ kind: "file", path }], writeScopes: [] },
      { readScopes, writeScopes: [] }
    );
  const evidencePaths = [
    ...(assignment.rationale?.sources ?? []),
    ...(item.sources ?? []),
  ].flatMap((source) => {
    if (source.kind !== "evidence") return [];
    const evidence = decisions.find(
      ({ specialistId }) => specialistId === source.specialistId
    )?.evidence[source.index];
    return evidence && allowed(evidence.path) ? [evidence.path] : [];
  });
  const exactScopes = readScopes.filter(
    ({ kind, path }) => kind === "file" && allowed(path)
  );
  const initialReadPaths = [...new Set(evidencePaths)].slice(0, 4);
  if (!initialReadPaths.length && exactScopes.length === 1)
    initialReadPaths.push(exactScopes[0].path);
  if (!initialReadPaths.length) return undefined;
  return {
    readScopes: initialReadPaths.map((path) => ({ kind: "file", path })),
    initialReadPaths,
  };
}
