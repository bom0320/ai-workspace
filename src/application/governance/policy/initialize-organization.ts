import { defaultOrganizationSpecialists } from "@/application/management/allocation/analysis-assignment/index.js";
import { z } from "zod";
import type { PathScope } from "@/contracts/repository/context-access-policy.js";
import { goalSpecSchema } from "@/contracts/goal.js";
import { staffingSystemPolicySchema } from "@/contracts/governance/staffing-system-policy.js";
import {
  assertGovernedGitConfiguration,
  getRepositoryHead,
  isRepositoryClean,
  listRepositoryFilesAtCommit,
} from "@/infrastructure/git/index.js";
import type { HumanConfirmation } from "@/infrastructure/terminal/index.js";
import {
  isContextPathAllowed,
  isContextScopeContained,
  isInspectablePath,
} from "@/services/repository-inspection/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import { consumeCurrentHumanConfirmation } from "../approval/shared/approval-input.js";
import {
  readCurrentStaffingDelegation,
  validateDelegationConfiguration,
} from "../approval/staffing/delegation/validate-delegation-configuration.js";
import { requireCurrentSystemRecord } from "./staffing/validate-staffing-policy.js";
import {
  resolveGovernanceRepository,
  withGovernanceLedger,
} from "../records/ledger/governance-transaction.js";
import {
  executionScopes,
  executionSystemPolicySchema,
  isExecutionScopeContained,
  scopedExecutionBoundsSchema,
} from "./execution/execution-system-policy.js";
import { executionPolicyBinding } from "./execution/validate-execution-policy.js";

const submissionSchema = z.strictObject({
  goal: goalSpecSchema,
  paths: z.array(z.string().min(1)).min(1).max(16).optional(),
  allowWriteProposal: z.boolean(),
  sharePaths: z.array(z.string().min(1)).optional(),
});

export function initializeOrganization(
  input: z.input<typeof submissionSchema>,
  receipt?: HumanConfirmation
) {
  let consumed = false;
  try {
    const submission = submissionSchema.parse(input);
    const root = resolveGovernanceRepository(submission.goal.targetRepository);
    const commit = getRepositoryHead(root);
    assertGovernedGitConfiguration(
      root,
      5000,
      submission.allowWriteProposal ? "worktree" : "read-only"
    );
    if (!isRepositoryClean(root))
      throw new Error("Organization requires a clean repository.");
    const files = listRepositoryFilesAtCommit(root, commit, {
      timeoutMs: 5000,
      ignoreReplaceObjects: true,
    });
    const trackedFiles = new Set(
      files
        .filter(
          ({ mode, path }) =>
            (mode === "100644" || mode === "100755") && isInspectablePath(path)
        )
        .map(({ path }) => path)
    );
    const explicitScopes =
      submission.paths &&
      [...new Set(submission.paths)].sort().map((path): PathScope => {
        if (trackedFiles.has(path)) return { kind: "file", path };
        if ([...trackedFiles].some((file) => file.startsWith(`${path}/`)))
          return { kind: "directory", path };
        throw new Error(
          "Select safe tracked files or directories at the current commit."
        );
      });
    if (
      explicitScopes?.some(
        (scope) =>
          !scopedExecutionBoundsSchema.shape.readScopes.element.safeParse(scope)
            .success
      )
    )
      throw new Error(
        "Select safe tracked files or directories at the current commit."
      );

    return withGovernanceLedger((ledger, save) => {
      const key = governanceDigest(root);
      const previous = ledger.repositories[key];
      const system = previous?.systems.at(-1);
      const currentExecution = previous?.executionPolicies?.at(-1);
      const now = Date.now();
      const existingStaffing =
        system && requireCurrentSystemRecord(system, root, now);
      const initialScopes =
        explicitScopes ??
        existingStaffing?.contextAccessPolicy.allowedScopes ??
        [
          ...new Map(
            [...trackedFiles].sort().map((file) => {
              const [path, ...descendants] = file.split("/");
              const scope: PathScope = {
                kind: descendants.length ? "directory" : "file",
                path,
              };
              return [path, scope] as const;
            })
          ).values(),
        ].filter(
          (scope) =>
            scopedExecutionBoundsSchema.shape.readScopes.element.safeParse(
              scope
            ).success
        );
      if (!initialScopes.length)
        throw new Error("Organization requires a nonempty initial read scope.");

      const staffing =
        existingStaffing ??
        staffingSystemPolicySchema.parse({
          repositoryRoot: root,
          phase: "phase-a",
          availableSpecialists: defaultOrganizationSpecialists,
          contextAccessPolicy: { allowedScopes: initialScopes },
          limits: {
            maxFilesPerRequest: 16,
            maxTotalFiles: 16,
            maxFileBytes: 65536,
            maxContextBytes: 262144,
            maxFileTreeEntries: 128,
          },
          maxAgentInvocations: 2,
          analysis: {
            maxTotalAnalysisInvocations: 3,
            maxRefinementRounds: 1,
          },
        });
      const active = previous && readCurrentStaffingDelegation(previous, now);
      if (currentExecution && !currentExecution.policy)
        throw new Error(
          "Execution policy was revoked. Use Governance administration to replace it."
        );

      // The existing write opt-in can bootstrap exact files explicitly chosen
      // for this submission. Directory write authority needs its own policy.
      const writePaths =
        explicitScopes?.filter(({ kind }) => kind === "file") ?? [];
      if (
        !currentExecution &&
        submission.allowWriteProposal &&
        (!writePaths.length || writePaths.length !== explicitScopes?.length)
      )
        throw new Error(
          "Configure an explicit write policy before requesting a write proposal without an exact file scope."
        );

      const executionPolicy =
        currentExecution?.policy ??
        executionSystemPolicySchema.parse({
          readScopes: initialScopes,
          writeScopes: submission.allowWriteProposal ? writePaths : [],
          ...(submission.allowWriteProposal && {
            workerMode: "codex-worktree",
          }),
          shellCommands: submission.allowWriteProposal
            ? ["git diff --check"]
            : [],
          budget: { maxExecutions: 8, maxTimeoutMs: 120000 },
          maxDelegationDurationMs: 60 * 60_000,
        });
      const executionBounds = executionScopes(executionPolicy);
      const permittedScopes = (scopes: PathScope[]) =>
        scopes.every((scope) =>
          isContextScopeContained(scope, { allowedScopes: initialScopes })
        );
      if (
        (explicitScopes &&
          (!permittedScopes(staffing.contextAccessPolicy.allowedScopes) ||
            (active && !permittedScopes(active.delegatedContextScopes)) ||
            !isExecutionScopeContained(executionBounds, {
              readScopes: explicitScopes,
              writeScopes: explicitScopes,
            }))) ||
        (!submission.allowWriteProposal &&
          (executionBounds.writeScopes.length ||
            executionPolicy.workerMode ||
            executionPolicy.shellCommands.length))
      )
        throw new Error(
          "Existing policy exceeds this submission. Review or narrow it in Governance administration."
        );
      const sharePaths = submission.sharePaths;
      if (
        sharePaths?.some(
          (path) =>
            !trackedFiles.has(path) ||
            !isContextPathAllowed(path, { allowedScopes: initialScopes })
        )
      )
        throw new Error(
          "Review sharing must stay inside the submitted file scope."
        );

      const binding = governanceDigest({
        action: "submit-organization-goal",
        root,
        commit,
        submission,
        initialScopes,
        staffing,
        executionPolicy,
        system,
        delegation: previous?.delegations.at(-1),
        currentExecution,
      });
      if (!receipt)
        return {
          status: "confirmation-required",
          binding,
          root,
          commit,
          readScopes: staffing.contextAccessPolicy.allowedScopes,
          executionBounds,
          reuse: !!(system && active && currentExecution),
        } as const;

      consumed = true;
      const approval = consumeCurrentHumanConfirmation(receipt, binding);
      if (
        !approval ||
        getRepositoryHead(root) !== commit ||
        !isRepositoryClean(root)
      )
        throw new Error("Goal submission or repository state changed.");
      const entry = previous ?? { systems: [], delegations: [], issuances: [] };
      if (!system)
        entry.systems.push({ configuration: staffing, version: 1, approval });
      // One Goal receipt authorizes this transaction. Purpose-specific evidence IDs
      // keep the existing Ledger uniqueness rules for the three resulting records.
      const evidence = (purpose: string) => ({
        ...approval,
        id: governanceDigest({ receipt: approval.id, purpose }),
      });
      const analysis = active ?? {
        allowedSpecialistIds: staffing.availableSpecialists.map(({ id }) => id),
        delegatedContextScopes: staffing.contextAccessPolicy.allowedScopes,
        maxAgentInvocations: Math.min(2, staffing.maxAgentInvocations),
        expiresAt: new Date(now + 24 * 60 * 60_000).toISOString(),
      };
      if (!active) {
        validateDelegationConfiguration(analysis, staffing, now);
        entry.delegations.push({
          ...analysis,
          id: `delegation-${evidence("analysis").id}`,
          version: 1,
          repositoryRoot: root,
          systemPolicyVersion: system?.version ?? 1,
          status: "active",
          approval: evidence("analysis"),
        });
      }
      if (!currentExecution) {
        (entry.executionPolicies ??= []).push({
          version: 1,
          repositoryRoot: root,
          policy: executionPolicy,
          binding: executionPolicyBinding(root, 1, executionPolicy),
          approval: evidence("execution-policy"),
          configuredAt: new Date().toISOString(),
        });
      }
      if (!system || !active || !currentExecution) {
        ledger.repositories[key] = entry;
        save();
      }
      const policyDigest = governanceDigest({
        status: "ready",
        configuration: staffing,
        version: system?.version ?? 1,
        assignmentConstraints: {
          allowedSpecialistIds: analysis.allowedSpecialistIds,
          delegatedContextScopes: analysis.delegatedContextScopes,
          maxAgentInvocations: analysis.maxAgentInvocations,
          ...("maxTotalAnalysisInvocations" in analysis &&
            analysis.maxTotalAnalysisInvocations !== undefined && {
              maxTotalAnalysisInvocations: analysis.maxTotalAnalysisInvocations,
            }),
        },
      });
      return { status: "ready", root, sharePaths, policyDigest } as const;
    });
  } finally {
    if (receipt && !consumed) consumeCurrentHumanConfirmation(receipt, "");
  }
}
