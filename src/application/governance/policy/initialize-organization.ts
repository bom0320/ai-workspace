import { defaultOrganizationSpecialists } from "@/application/management/allocation/analysis-assignment/index.js";
import { z } from "zod";
import { goalSpecSchema } from "@/contracts/goal.js";
import { staffingSystemPolicySchema } from "@/contracts/governance/staffing-system-policy.js";
import {
  assertGovernedGitConfiguration,
  getRepositoryHead,
  isRepositoryClean,
  listRepositoryFilesAtCommit,
} from "@/infrastructure/git/index.js";
import type { HumanConfirmation } from "@/infrastructure/terminal/index.js";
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
} from "./execution/execution-system-policy.js";
import { executionPolicyBinding } from "./execution/validate-execution-policy.js";

const submissionSchema = z.strictObject({
  goal: goalSpecSchema,
  paths: z.array(z.string().min(1)).min(1).max(16),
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
    const paths = [...new Set(submission.paths)].sort();
    if (submission.sharePaths?.some((path) => !paths.includes(path)))
      throw new Error(
        "Review sharing must stay inside the submitted file scope."
      );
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
    if (
      paths.some(
        (path) =>
          !files.some(
            (file) =>
              file.path === path && ["100644", "100755"].includes(file.mode)
          )
      )
    )
      throw new Error("Select tracked regular files at the current commit.");

    const readScopes = paths.map((path) => ({ kind: "file" as const, path }));
    const proposed = executionSystemPolicySchema.parse({
      readPaths: paths,
      writePaths: submission.allowWriteProposal ? paths : [],
      ...(submission.allowWriteProposal && { workerMode: "codex-worktree" }),
      shellCommands: submission.allowWriteProposal ? ["git diff --check"] : [],
      budget: { maxExecutions: 8, maxTimeoutMs: 120000 },
      maxDelegationDurationMs: 60 * 60_000,
    });

    return withGovernanceLedger((ledger, save) => {
      const key = governanceDigest(root);
      const previous = ledger.repositories[key];
      const system = previous?.systems.at(-1);
      const currentExecution = previous?.executionPolicies?.at(-1);
      const now = Date.now();
      const staffing = system
        ? requireCurrentSystemRecord(system, root, now)
        : staffingSystemPolicySchema.parse({
            repositoryRoot: root,
            phase: "phase-a",
            availableSpecialists: defaultOrganizationSpecialists,
            contextAccessPolicy: { allowedScopes: readScopes },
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
      const permittedPaths = (scopes: { kind: string; path: string }[]) =>
        scopes.every(
          ({ kind, path }) => kind === "file" && paths.includes(path)
        );
      if (
        !permittedPaths(staffing.contextAccessPolicy.allowedScopes) ||
        (active && !permittedPaths(active.delegatedContextScopes)) ||
        (currentExecution?.policy &&
          (!isExecutionScopeContained(
            executionScopes(currentExecution.policy),
            executionScopes(proposed)
          ) ||
            (!submission.allowWriteProposal &&
              (currentExecution.policy.workerMode ||
                currentExecution.policy.shellCommands.length))))
      )
        throw new Error(
          "Existing policy exceeds this submission. Review or narrow it in Governance administration."
        );

      const binding = governanceDigest({
        action: "submit-organization-goal",
        root,
        commit,
        submission,
        paths,
        staffing,
        proposed,
        system,
        delegation: previous?.delegations.at(-1),
        currentExecution,
      });
      if (!receipt)
        return {
          status: "confirmation-required",
          binding,
          root,
          paths,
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
        delegatedContextScopes: readScopes,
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
          policy: proposed,
          binding: executionPolicyBinding(root, 1, proposed),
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
      return { status: "ready", root, paths, policyDigest } as const;
    });
  } finally {
    if (receipt && !consumed) consumeCurrentHumanConfirmation(receipt, "");
  }
}
