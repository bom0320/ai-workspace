import type { AcceptedDeliveryInput } from "@/application/governance/approval/final-review/index.js";
import {
  applyPatch,
  assertGovernedGitConfiguration,
  assertDeliveryRepositoryIdle,
  commitChanges,
  getCurrentBranch,
  getPushDestination,
  getRepositoryHead,
  isRepositoryClean,
  pushCurrentBranch,
  PushBlockedError,
  stagePaths,
  verifyDeliveryChanges,
} from "@/infrastructure/git/index.js";
import {
  confirmHumanAction,
  consumeHumanConfirmation,
} from "@/infrastructure/terminal/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import { askCommitMessage } from "../../prompts/delivery/index.js";
import { prepareDeliveryTarget } from "./delivery-target.js";
import type { ExecutionResult } from "@/application/task-execution/index.js";

import { runApplyCommand, type ApplyResult } from "./apply.js";
import {
  runCommitCommand,
  isValidCommitMessage,
  type CommitResult,
} from "./commit.js";
import { runPushCommand, type PushResult } from "./push.js";

export type DeliveryResult = {
  apply: ApplyResult;
  commit?: CommitResult;
  push?: PushResult;
};

export async function runPostExecutionDelivery({
  repositoryRoot,
  executionResult,
}: {
  repositoryRoot: string;
  executionResult: ExecutionResult;
}): Promise<DeliveryResult> {
  const apply = await runApplyCommand(repositoryRoot, executionResult);
  const result: DeliveryResult = { apply };
  if (apply.status !== "applied") return result;
  result.commit = await runCommitCommand(
    repositoryRoot,
    executionResult.evidence.changedPaths ?? []
  );
  if (result.commit.status !== "committed") return result;
  result.push = await runPushCommand(repositoryRoot, result.commit.commitSha);
  return result;
}

/** Explicit caller entry point. Phase B never calls this function. */
export async function runFinalResultDelivery(
  input: AcceptedDeliveryInput
): Promise<
  DeliveryResult & {
    eligibility: "ready" | "not-requested" | "not-needed" | "blocked";
  }
> {
  let prepared: ReturnType<typeof prepareDeliveryTarget>;
  try {
    prepared = prepareDeliveryTarget(input);
  } catch {
    return {
      eligibility: "blocked",
      apply: {
        status: "blocked",
        reason:
          "Accepted delivery provenance, policy, or artifact could not be verified.",
      },
    };
  }
  if (prepared.status !== "ready")
    return { eligibility: prepared.status, apply: { status: "skipped" } };

  const { description, digest, revalidate } = prepared;
  const { repositoryRoot: root, baseCommit, paths } = description;
  const stageContext = {
    target: digest,
    repository: root,
    baseCommit,
    paths,
    patchDigest: description.artifacts.patchDigest,
  };
  const confirm = (
    stage: "Apply" | "Commit" | "Push",
    particulars: {
      branch: string;
      url?: string;
      [field: string]: string | undefined;
    }
  ) => {
    const details = { ...stageContext, ...particulars };
    const { url, ...display } = details;
    const visible = url
      ? { ...display, url: url.replace(/(\w+:\/\/)[^/@]+@/, "$1[redacted]@") }
      : display;
    const binding = governanceDigest({
      purpose: "final-result-delivery",
      stage,
      details,
    });
    return !!consumeHumanConfirmation(
      confirmHumanAction(
        binding,
        `${stage} accepted final result\n${JSON.stringify(visible, null, 2)}`
      ) ?? undefined,
      binding
    );
  };
  const checkGit = () => {
    assertGovernedGitConfiguration(root, 5000);
    assertDeliveryRepositoryIdle(root);
  };
  const reason = (error: unknown) =>
    error instanceof Error ? error.message : "Delivery operation failed.";
  const result: DeliveryResult & { eligibility: "ready" } = {
    eligibility: "ready",
    apply: { status: "skipped" },
  };

  let branch: string;
  try {
    checkGit();
    branch = getCurrentBranch(root);
    if (!isRepositoryClean(root) || getRepositoryHead(root) !== baseCommit)
      return {
        ...result,
        apply: {
          status: "blocked",
          reason: "Repository must be clean and at the approved base commit.",
        },
      };
    if (!confirm("Apply", { branch })) return result;
    const target = revalidate();
    checkGit();
    if (getCurrentBranch(root) !== branch)
      throw new Error("Branch changed after Apply approval.");
    applyPatch(root, target.patch, baseCommit);
    result.apply = { status: "applied" };
  } catch (error) {
    return { ...result, apply: { status: "failed", reason: reason(error) } };
  }

  let commitSha: string;
  try {
    const message = await askCommitMessage();
    if (!message) return { ...result, commit: { status: "skipped" } };
    if (!isValidCommitMessage(message) || message !== message.trimEnd())
      return {
        ...result,
        commit: { status: "blocked", reason: "Invalid commit message." },
      };

    checkGit();
    const before = revalidate();
    const tree = verifyDeliveryChanges(root, baseCommit, paths, before.patch);
    if (getCurrentBranch(root) !== branch)
      throw new Error("Branch changed before Commit approval.");
    if (!confirm("Commit", { branch, message, tree }))
      return { ...result, commit: { status: "skipped" } };

    const current = revalidate();
    checkGit();
    if (
      getCurrentBranch(root) !== branch ||
      verifyDeliveryChanges(root, baseCommit, paths, current.patch) !== tree
    )
      throw new Error("Repository changed after Commit approval.");
    stagePaths(root, paths);
    commitSha = commitChanges(root, message, {
      branch,
      base: baseCommit,
      tree,
    });
    result.commit = { status: "committed", commitSha };
  } catch (error) {
    return { ...result, commit: { status: "failed", reason: reason(error) } };
  }

  try {
    checkGit();
    const destination = getPushDestination(root, commitSha);
    if (destination.branch !== branch)
      throw new PushBlockedError(
        "Delivery branch changed before Push approval."
      );
    if (!confirm("Push", { commitSha, ...destination }))
      return { ...result, push: { status: "skipped" } };
    revalidate();
    checkGit();
    pushCurrentBranch(root, commitSha, destination);
    result.push = { status: "pushed" };
  } catch (error) {
    result.push = {
      status: error instanceof PushBlockedError ? "blocked" : "failed",
      reason: reason(error),
    };
  }
  return result;
}
