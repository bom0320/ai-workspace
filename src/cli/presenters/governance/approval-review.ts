import type { StaffingApprovalResult } from "@/application/governance/index.js";

type ApprovalRequest = Extract<
  StaffingApprovalResult,
  { status: "approval-required" }
>;

// Returns the exact review text; secure terminal I/O and confirmation stay with
// the caller. Displaying a proposal never changes its approval state.
export function formatGovernanceReview(request: ApprovalRequest): string {
  const lines = [
    request.reason,
    JSON.stringify(request.subject, null, 2),
    "Phase A read-only analysis only. Scope limits apply per Scope, and total analysis limits apply across the initial Scope and its refinements. No natural-language compliance or execution authority is implied.",
  ];
  if (request.kind === "delegation" && request.subject !== null)
    lines.push(
      "Future Goals within this delegation may be approved without per-Goal Human input."
    );
  return lines.join("\n");
}
