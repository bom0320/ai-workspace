import { z } from "zod";
import type { PathScope } from "@/contracts/repository/context-access-policy.js";
import { goalSpecSchema } from "@/contracts/goal.js";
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
import { initialHumanDelegationDurationMs } from "../../approval/staffing/delegation/build-initial-human-delegation.js";
import { consumeCurrentHumanConfirmation } from "../../approval/shared/approval-input.js";
import { resolveExistingPolicies } from "./resolve-existing-policies.js";
import { prepareMissingPolicies } from "./prepare-missing-policies.js";
import {
  resolveGovernanceRepository,
  withGovernanceLedger,
} from "../../records/ledger/governance-transaction.js";
import {
  executionScopes,
  isExecutionScopeContained,
  scopedExecutionBoundsSchema,
} from "../repository/execution/repository-execution-policy.js";
import { executionPolicyBinding } from "../repository/execution/validate-execution-policy.js";

const submissionSchema = z.strictObject({
  goal: goalSpecSchema,
  paths: z.array(z.string().min(1)).min(1).max(16).optional(),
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
    assertGovernedGitConfiguration(root, 5000, "read-only");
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
      const now = Date.now();
      const existing = resolveExistingPolicies(previous, root, now);
      const { system, active, currentExecution } = existing;
      const { initialScopes, staffing, executionPolicy, analysis } =
        prepareMissingPolicies(
          existing,
          root,
          trackedFiles,
          explicitScopes,
          now
        );
      const executionBounds = executionScopes(executionPolicy);
      const permittedScopes = (scopes: PathScope[]) =>
        scopes.every((scope) =>
          isContextScopeContained(scope, { allowedScopes: initialScopes })
        );
      if (
        explicitScopes &&
        (!permittedScopes(staffing.contextAccessPolicy.allowedScopes) ||
          !permittedScopes(analysis.delegatedContextScopes) ||
          !isExecutionScopeContained(executionBounds, {
            readScopes: explicitScopes,
            writeScopes: explicitScopes,
          }))
      )
        throw new Error(
          "Existing policy exceeds this submission. Review or narrow it in Governance administration."
        );
      if (
        executionBounds.writeScopes.length ||
        executionPolicy.workerMode ||
        executionPolicy.shellCommands.length
      )
        assertGovernedGitConfiguration(root, 5000, "worktree");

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
      const ready = {
        status: "ready",
        root,
        sharePaths,
        policyDigest,
      } as const;
      if (system && active && currentExecution) {
        if (
          receipt ||
          getRepositoryHead(root) !== commit ||
          !isRepositoryClean(root) ||
          Date.parse(active.expiresAt) <= Date.now()
        )
          throw new Error(
            "Governance approval is no longer required or repository state changed."
          );
        return ready;
      }

      // The receipt binds the duration, which is stable across the review.
      // The absolute expiry of a new delegation is assigned when it is issued.
      const { expiresAt, ...conditions } = analysis;
      const initialDelegation = active
        ? undefined
        : { ...conditions, durationMs: initialHumanDelegationDurationMs };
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
        initialDelegation,
      });
      if (!receipt)
        return {
          status: "confirmation-required",
          binding,
          root,
          commit,
          readScopes: staffing.contextAccessPolicy.allowedScopes,
          executionBounds,
          executionPolicy,
          analysisDelegation: initialDelegation ?? { ...conditions, expiresAt },
          renewal: !!existing.renewal,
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
      if (initialDelegation) {
        const prior = entry.delegations.at(-1);
        if (prior) prior.status = "superseded";
        entry.delegations.push({
          ...conditions,
          expiresAt: new Date(
            Date.now() + initialDelegation.durationMs
          ).toISOString(),
          id: prior?.id ?? `delegation-${evidence("analysis").id}`,
          version: (prior?.version ?? 0) + 1,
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
      ledger.repositories[key] = entry;
      save();
      return ready;
    });
  } finally {
    if (receipt && !consumed) consumeCurrentHumanConfirmation(receipt, "");
  }
}
