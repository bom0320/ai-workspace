import { z, ZodError } from "zod";

import { assertRepositoryMatchesSnapshot } from "@/services/repository-snapshot/index.js";

import { CodexCEOError, runCodexCEO } from "../../ceo/codex-ceo.js";
import type { RunStaffingOptions } from "../../data-flow/input.js";
import type { StaffingRunResult } from "../../data-flow/output.js";
import {
  ceoStaffingDecisionSchema,
  type CEOStaffingAgent,
  type StaffingDraft,
} from "../../protocol/ceo.js";
import {
  discoverStaffingContext,
  browseStaffingContext,
  createStaffingContext,
  inspectStaffingContext,
  type DiscoverStaffingContextOptions,
} from "../inspection/discover-context.js";

import { assertContextBudget } from "../inspection/context-policy.js";
import type { StaffingContextState } from "../../model/state.js";
export type StaffingLoopOptions = DiscoverStaffingContextOptions &
  Pick<
    RunStaffingOptions,
    "maxRounds" | "timeoutMs" | "agent" | "checkDelegation"
  >;

type StaffingLoopResult =
  | Exclude<StaffingRunResult, { status: "proposed" }>
  | {
      status: "proposed";
      draft: StaffingDraft;
      rounds: number;
      state: StaffingContextState;
    };

const callLimitsSchema = z
  .object({
    maxRounds: z.number().int().positive(),
    timeoutMs: z.number().int().positive().max(2_147_483_647).optional(),
  })
  .strict();

type Failure = Extract<StaffingRunResult, { status: "failed" }>["failure"];

export async function runStaffingLoop(
  options: StaffingLoopOptions,
  checkProposal?: (
    candidate: Extract<StaffingLoopResult, { status: "proposed" }>
  ) => Extract<StaffingRunResult, { status: "failed" }> | undefined
): Promise<StaffingLoopResult> {
  let rounds = 0;
  const fail = (
    failure: Failure,
    reason: string
  ): Extract<StaffingRunResult, { status: "failed" }> => ({
    status: "failed",
    failure,
    reason,
    rounds,
  });
  const limits = callLimitsSchema.safeParse({
    maxRounds: options.maxRounds,
    timeoutMs: options.timeoutMs,
  });
  if (!limits.success)
    return fail(
      "invalid-input",
      "CEO maxRounds and timeoutMs must be valid positive integer limits."
    );

  const discovery = discoverStaffingContext(options);
  if (discovery.status === "failed") {
    return fail(
      "discovery",
      "Staffing context discovery failed; check inputs, repository state, allowlist and inspection limits."
    );
  }
  let state = discovery.state;
  const deadline = options.checkDelegation
    ? Date.now() + (limits.data.timeoutMs ?? 15 * 60_000)
    : undefined;
  let revisionReason: string | undefined;
  let previousDraft: StaffingDraft | undefined;
  while (rounds < limits.data.maxRounds) {
    if (options.checkDelegation && !options.checkDelegation())
      return fail(
        "delegation-unavailable",
        "The Staffing delegation is no longer current."
      );
    if (deadline !== undefined && deadline <= Date.now())
      return fail("timeout", "CEO Staffing exhausted its time limit.");
    try {
      assertRepositoryMatchesSnapshot(state.snapshot);
    } catch {
      return fail(
        "snapshot-drift",
        "Repository no longer matches the captured staffing Snapshot."
      );
    }

    let context;
    try {
      context = {
        ...createStaffingContext(state),
        ...(revisionReason && { revisionReason, previousDraft }),
      };
      if (revisionReason) assertContextBudget(context);
    } catch {
      return fail(
        "discovery",
        "Unable to project StaffingContext from Harness state."
      );
    }

    let output: unknown;
    rounds += 1;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutMs =
        deadline === undefined
          ? limits.data.timeoutMs
          : Math.max(1, deadline - Date.now());
      const agent: CEOStaffingAgent =
        options.agent ?? ((input) => runCodexCEO(input, { timeoutMs }));
      output =
        deadline === undefined
          ? await agent(context)
          : await Promise.race([
              agent(context),
              new Promise<never>((_, reject) => {
                timer = setTimeout(
                  () =>
                    reject(
                      new CodexCEOError(
                        "timeout",
                        "CEO Staffing exhausted its time limit."
                      )
                    ),
                  timeoutMs
                );
              }),
            ]);
    } catch (error) {
      if (error instanceof CodexCEOError)
        return fail(error.failure, error.message);
      if (error instanceof ZodError)
        return fail(
          "schema-validation",
          "CEO response failed the staffing decision schema."
        );
      return fail("agent-process", "CEO staffing agent failed.");
    } finally {
      clearTimeout(timer);
    }

    // Required even for the final propose/escalate response. Also checked before
    // inspecting or calling the CEO again; no returned decision grants authority.
    try {
      assertRepositoryMatchesSnapshot(state.snapshot);
    } catch {
      return fail(
        "snapshot-drift",
        "Repository changed during the CEO staffing call."
      );
    }
    const parsed = ceoStaffingDecisionSchema.safeParse(output);
    if (!parsed.success)
      return fail(
        "schema-validation",
        "CEO response failed the staffing decision schema."
      );
    const decision = parsed.data;
    if (decision.type === "propose") {
      if (options.checkDelegation && !options.checkDelegation())
        return fail(
          "delegation-unavailable",
          "The Staffing delegation is no longer current."
        );
      const candidate = {
        status: "proposed" as const,
        draft: decision.draft,
        rounds,
        state,
      };
      const rejection = checkProposal?.(candidate);
      if (!rejection) return candidate;
      if (
        rejection.failure !== "delegation-scope" ||
        rounds === limits.data.maxRounds
      )
        return rejection;
      revisionReason = rejection.reason;
      previousDraft = decision.draft;
      continue;
    }
    if (decision.type === "escalate")
      return {
        status: "escalated",
        reason: decision.reason,
        questions: decision.questions,
        rounds,
      };
    if (rounds === limits.data.maxRounds)
      return fail(
        "round-limit",
        "CEO staffing round limit reached before further discovery or inspection."
      );

    if (decision.type === "discover") {
      if (options.checkDelegation && !options.checkDelegation())
        return fail(
          "delegation-unavailable",
          "The Staffing delegation is no longer current."
        );
      if (deadline !== undefined && deadline <= Date.now())
        return fail("timeout", "CEO Staffing exhausted its time limit.");
      const page = browseStaffingContext(state, decision);
      if (options.checkDelegation && !options.checkDelegation())
        return fail(
          "delegation-unavailable",
          "The Staffing delegation is no longer current."
        );
      if (page.status === "failed") {
        try {
          assertRepositoryMatchesSnapshot(state.snapshot);
        } catch {
          return fail(
            "snapshot-drift",
            "Repository changed during staffing discovery."
          );
        }
        return fail(
          "discovery",
          "Staffing discovery request failed its path or budget checks."
        );
      }
      state = page.state;
      continue;
    }

    const inspection = inspectStaffingContext(state, decision);
    if (inspection.status === "failed") {
      try {
        assertRepositoryMatchesSnapshot(state.snapshot);
      } catch {
        return fail(
          "snapshot-drift",
          "Repository changed during staffing inspection."
        );
      }
      return fail(
        "inspection",
        "Staffing inspection failed; request did not satisfy file access or inspection budget checks."
      );
    }
    state = inspection.state;
  }
  return fail("round-limit", "CEO staffing round limit reached.");
}
