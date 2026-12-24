import type { ContextAccessPolicy } from "@/contracts/repository/context-access-policy.js";
import {
  isInspectablePath,
  selectGoalMentionedPaths,
  validateContextAccessPolicy,
} from "@/services/repository-inspection/index.js";
import { basename } from "node:path";

import {
  assertRepositoryMatchesSnapshot,
  captureRepositorySnapshot,
} from "@/services/repository-snapshot/index.js";
import {
  specialistDefinitionsSchema,
  type SpecialistDefinition,
} from "@/contracts/specialist/definition.js";
import { goalSpecSchema, type GoalSpec } from "@/contracts/goal.js";
import { listRepositoryFilesAtCommit } from "@/infrastructure/git/index.js";

import type { StaffingContextState } from "../../model/state.js";
import { ceoStaffingDecisionSchema } from "../../protocol/ceo.js";
import {
  staffingContextSchema,
  staffingAssignmentConstraintsSchema,
  type StaffingAssignmentConstraints,
  type StaffingContext,
} from "../../protocol/context.js";
import {
  staffingInspectionLimitsSchema,
  type StaffingInspectionLimits,
} from "@/contracts/governance/staffing-system-policy.js";
import { addInspectedFiles, loadRepositoryMetadata } from "./inspect-files.js";
import { seedInitialFiles } from "./initial-seeding.js";
import {
  assertContextBudget,
  byteLength,
  listAllowedFilePaths,
} from "./context-policy.js";
import { directoryEntries, projectFileTree } from "./project-file-tree.js";

// Keep Context types available through this module and the public API.
export type { StaffingContextState } from "../../model/state.js";

export type StaffingContextResult =
  | { status: "ready"; state: StaffingContextState }
  | { status: "failed"; reason: string };

export type DiscoverStaffingContextOptions = {
  goal: GoalSpec;
  repositoryPath: string;
  availableSpecialists: SpecialistDefinition[];
  limits: StaffingInspectionLimits;
  // Harness-owned access ceiling; required even when access is explicitly empty.
  contextAccessPolicy: ContextAccessPolicy;
  assignmentConstraints?: StaffingAssignmentConstraints;
  maxTotalAnalysisInvocations?: number;
};

function validateDiscoveryInput(options: DiscoverStaffingContextOptions) {
  const goal = goalSpecSchema.strict().parse(options.goal);
  const limits = staffingInspectionLimitsSchema.parse(options.limits);
  const specialists = specialistDefinitionsSchema.parse(
    options.availableSpecialists
  );
  if ("allowedContextPaths" in options)
    throw new Error(
      "Legacy allowedContextPaths is not a current Discovery input."
    );
  const contextAccessPolicy = validateContextAccessPolicy(
    options.contextAccessPolicy
  );
  return { goal, limits, specialists, contextAccessPolicy };
}

function failed(error: unknown): StaffingContextResult {
  return {
    status: "failed",
    reason:
      error instanceof Error
        ? error.message
        : "Staffing context discovery failed.",
  };
}

export function discoverStaffingContext(
  options: DiscoverStaffingContextOptions
): StaffingContextResult {
  try {
    const { goal, limits, specialists, contextAccessPolicy } =
      validateDiscoveryInput(options);
    const constraints = staffingAssignmentConstraintsSchema
      .optional()
      .parse(options.assignmentConstraints);
    const snapshot = captureRepositorySnapshot(options.repositoryPath);
    assertRepositoryMatchesSnapshot(snapshot);
    const files = listRepositoryFilesAtCommit(
      snapshot.repositoryRoot,
      snapshot.commitSha
    );
    const fileTree = listAllowedFilePaths(files, contextAccessPolicy);
    let context: StaffingContext = {
      goal,
      repository: {
        name: basename(snapshot.repositoryRoot),
        commitSha: snapshot.commitSha,
        fileTree: [],
        packageScripts: {},
      },
      inspectedFiles: [],
      availableSpecialists: specialists
        .filter(
          ({ id }) =>
            !constraints || constraints.allowedSpecialistIds.includes(id)
        )
        .map(({ id, role, objective }) => ({
          id,
          role,
          objective,
        })),
      ...(constraints && { assignmentConstraints: constraints }),
      ...(options.maxTotalAnalysisInvocations !== undefined && {
        maxTotalAnalysisInvocations:
          staffingContextSchema.shape.maxTotalAnalysisInvocations.parse(
            options.maxTotalAnalysisInvocations
          ),
      }),
      limits,
      remainingInspectionBudget: limits.maxTotalFiles,
    };
    assertContextBudget(context);
    context = loadRepositoryMetadata(
      snapshot,
      files,
      context,
      contextAccessPolicy
    );
    const selected = selectGoalMentionedPaths(fileTree, goal.objective);
    const fullContext = {
      ...context,
      repository: { ...context.repository, fileTree },
    };
    if (
      fileTree.length <= limits.maxFileTreeEntries &&
      byteLength(fullContext) <= limits.maxContextBytes
    ) {
      context = fullContext;
    } else {
      const entries = directoryEntries(fileTree);
      const related = new Set(selected);
      context = projectFileTree(context, [
        ...selected.map((path) => ({ path, directory: false })),
        ...entries.filter(
          ({ path, directory }) => !directory && !related.has(path)
        ),
        ...entries.filter(({ directory }) => directory),
      ]);
    }
    const state = seedInitialFiles(
      { snapshot, context, files, contextAccessPolicy },
      selected
    );
    assertRepositoryMatchesSnapshot(snapshot);
    return { status: "ready", state };
  } catch (error) {
    return failed(error);
  }
}

// Pure AI-facing projection; clone so CEO adapters cannot mutate Harness state.
export function createStaffingContext(
  state: StaffingContextState
): StaffingContext {
  return staffingContextSchema.parse(state.context);
}

export function inspectStaffingContext(
  state: StaffingContextState,
  request: unknown
): StaffingContextResult {
  try {
    const decision = ceoStaffingDecisionSchema.parse(request);
    if (decision.type !== "inspect")
      throw new Error("Expected a CEO inspect request.");
    assertRepositoryMatchesSnapshot(state.snapshot);
    const next = addInspectedFiles(state, decision.paths);
    assertRepositoryMatchesSnapshot(state.snapshot);
    return { status: "ready", state: next };
  } catch (error) {
    return failed(error);
  }
}

export function browseStaffingContext(
  state: StaffingContextState,
  request: unknown
): StaffingContextResult {
  try {
    const decision = ceoStaffingDecisionSchema.parse(request);
    if (decision.type !== "discover")
      throw new Error("Expected a CEO discover request.");
    assertRepositoryMatchesSnapshot(state.snapshot);
    const { directory, query, offset = 0 } = decision;
    if (directory !== undefined && !isInspectablePath(directory))
      throw new Error("Discovery directory is unavailable.");
    const prefix = directory === undefined ? "" : `${directory}/`;
    const paths = listAllowedFilePaths(
      state.files,
      state.contextAccessPolicy
    ).filter((path) => path.startsWith(prefix));
    if (directory !== undefined && paths.length === 0)
      throw new Error("Discovery directory is unavailable.");
    const search = query?.toLowerCase();
    const entries = search
      ? paths
          .filter((path) => path.toLowerCase().includes(search))
          .map((path) => ({ path, directory: false }))
      : directoryEntries(paths, prefix);
    if (offset > entries.length)
      throw new Error("Discovery offset is outside the result set.");
    const context = projectFileTree(state.context, entries.slice(offset), {
      offset,
      directory,
      query,
    });
    assertRepositoryMatchesSnapshot(state.snapshot);
    return { status: "ready", state: { ...state, context } };
  } catch (error) {
    return failed(error);
  }
}
