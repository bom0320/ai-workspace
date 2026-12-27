import {
  directionActionSchema,
  prepareDirectionConfirmation,
  type DirectionReview,
} from "@/application/governance/index.js";
import {
  chooseHumanAction,
  sanitizeTerminalText,
} from "@/infrastructure/terminal/index.js";

export function collectDirectionReviewAction(presentation: DirectionReview) {
  const { review } = prepareDirectionConfirmation({
    reviewId: presentation.id,
    binding: presentation.binding,
    action: "reject",
  });
  const proposal = review.executionDelegationProposal;
  const bounds =
    proposal &&
    ("readScopes" in proposal
      ? {
          read: proposal.readScopes.map(({ kind, path }) => `${kind}: ${path}`),
          write: proposal.writeScopes.map(
            ({ kind, path }) => `${kind}: ${path}`
          ),
        }
      : { read: [], write: [] });
  const lines = [
    "Direction Approval",
    review.proposal.direction.text,
    ...review.proposal.rationale.map(({ text }) => `Reason: ${text}`),
    ...review.proposal.tradeoffs.map(
      ({ benefit, cost, reason }) =>
        `Trade-off: ${benefit} / ${cost} — ${reason}`
    ),
    ...review.proposal.risks.map(({ text }) => `Risk: ${text}`),
    ...review.proposal.unresolvedIssues.map(
      ({ text }) => `Unresolved: ${text}`
    ),
    ...(proposal
      ? [
          `Requested read scope: ${bounds?.read.join(", ") || "none"}`,
          `Requested write scope: ${bounds?.write.join(", ") || "none"}`,
          `Requested review sharing scope: ${proposal.shareScopes?.map(({ kind, path }) => `${kind}: ${path}`).join(", ") || "none"}`,
          `Verification commands: ${proposal.shellCommands.join(", ") || "none"}`,
          `Proposed delegation budget ceiling: ${proposal.budget.maxExecutions} execution reservations, up to ${proposal.budget.maxTimeoutMs} ms per execution`,
          `Proposed delegation duration: ${proposal.durationMs} ms from selection`,
          `Rationale: ${proposal.rationale}`,
          ...(proposal.workerMode
            ? [
                "Codex may edit in an isolated workspace and execute development commands. Host files may be readable. Scope checks cannot undo side effects.",
              ]
            : []),
        ]
      : ["Joint execution scope is unavailable."]),
  ];
  const resolve = (choice: object) => {
    const action = directionActionSchema.parse({
      reviewId: review.id,
      binding: review.binding,
      ...choice,
    });
    return { action, binding: prepareDirectionConfirmation(action).binding };
  };

  for (;;) {
    let showDetails = false;
    const selection = chooseHumanAction(lines.join("\n"), [
      ...(proposal
        ? [
            {
              label: "Approve direction, execution and review sharing",
              resolve: () => {
                const {
                  durationMs,
                  synthesisDigest: _digest,
                  rationale: _rationale,
                  sources: _sources,
                  ...grant
                } = proposal;
                return resolve({
                  action: "approve",
                  executionDelegation: {
                    ...grant,
                    expiresAt: new Date(Date.now() + durationMs).toISOString(),
                  },
                });
              },
            },
          ]
        : []),
      {
        label: "Request revision",
        resolve: (read) => {
          const feedback = read("Revision feedback: ");
          return feedback
            ? resolve({ action: "request-revision", feedback })
            : null;
        },
      },
      { label: "Reject", resolve: () => resolve({ action: "reject" }) },
      {
        label: "View full direction, decision sources and requested scope",
        resolve: () => {
          console.log(
            sanitizeTerminalText(
              JSON.stringify(
                {
                  reviewId: review.id,
                  binding: review.binding,
                  proposal: review.proposal,
                  delegation: proposal,
                },
                null,
                2
              )
            )
          );
          showDetails = true;
          return null;
        },
      },
    ]);
    if (!showDetails) return selection;
  }
}
