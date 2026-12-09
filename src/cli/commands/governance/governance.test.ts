import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  configureHumanDelegation,
  configureStaffingSystemPolicy,
  type StaffingApprovalResult,
} from "@/application/governance/index.js";
import { confirmHumanAction } from "@/infrastructure/terminal/index.js";
import { runGovernanceCli } from "./governance.js";

vi.mock("@/application/governance/index.js", () => ({
  configureHumanDelegation: vi.fn(),
  configureStaffingSystemPolicy: vi.fn(),
}));
vi.mock("@/infrastructure/terminal/index.js", () => ({
  confirmHumanAction: vi.fn(),
}));
let root: string;
const proposal = {
  id: "proposal-1",
  goal: {
    objective: "Review login",
    targetRepository: "example",
    constraints: ["Preserve keyboard navigation", "No code edits"],
  },
  snapshot: { repositoryRoot: "/repository", commitSha: "abc" },
  intent: {
    problem: "Login",
    desiredOutcome: "Analysis",
    considerations: [],
    uncertainties: [],
  },
  assignments: [
    {
      assignmentId: "a1",
      specialistId: "frontend",
      objective: "Review feedback",
      contextPaths: ["src/login.ts"],
      rationale: "Frontend",
    },
  ],
  budget: { maxAgentInvocations: 2 },
  rationale: "Analyze",
};
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "governance-cli-"));
  vi.resetAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  writeFileSync(join(root, "proposal.json"), JSON.stringify(proposal));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});
function required(
  kind: "delegation" | "system-policy",
  subject: unknown
): StaffingApprovalResult {
  return {
    status: "approval-required",
    kind,
    subject,
    binding: "exact-binding",
    reason: "Outside delegated Context",
  } as StaffingApprovalResult;
}
describe("Governance CLI Human decision surface", () => {
  it("rejects retired Staffing approval without requesting Human input", async () => {
    expect(
      await runGovernanceCli(["approve", join(root, "proposal.json")])
    ).toBe(1);
    expect(confirmHumanAction).not.toHaveBeenCalled();
  });
  it("does not retry configuration when terminal confirmation is unavailable", async () => {
    writeFileSync(join(root, "system.json"), "{}");
    vi.mocked(configureStaffingSystemPolicy).mockReturnValue(
      required("system-policy", {})
    );
    vi.mocked(confirmHumanAction).mockReturnValue(null);
    expect(await runGovernanceCli(["setup", join(root, "system.json")])).toBe(
      1
    );
    expect(configureStaffingSystemPolicy).toHaveBeenCalledTimes(1);
  });
  it("requires Human confirmation for initial System Policy configuration", async () => {
    const configuration = { repositoryRoot: "/repository", phase: "phase-a" };
    writeFileSync(join(root, "system.json"), JSON.stringify(configuration));
    vi.mocked(configureStaffingSystemPolicy)
      .mockReturnValueOnce(required("system-policy", configuration))
      .mockReturnValue({ status: "configured", version: 1 });
    vi.mocked(confirmHumanAction).mockReturnValue({ token: "receipt" });
    expect(await runGovernanceCli(["setup", join(root, "system.json")])).toBe(
      0
    );
    expect(configureStaffingSystemPolicy).toHaveBeenCalledTimes(2);
    expect(vi.mocked(confirmHumanAction).mock.calls[0][1]).toContain(
      '"phase": "phase-a"'
    );
  });
  it("routes delegation replacement and revocation separately from staffing approval", async () => {
    writeFileSync(
      join(root, "delegation.json"),
      JSON.stringify({
        allowedSpecialistIds: ["frontend"],
        delegatedContextScopes: [{ kind: "file", path: "src/login.ts" }],
        maxAgentInvocations: 2,
        expiresAt: "2027-01-01T00:00:00.000Z",
      })
    );
    vi.mocked(configureHumanDelegation).mockReturnValue({
      status: "configured",
      version: 2,
    });
    expect(
      await runGovernanceCli([
        "delegate",
        "/repository",
        join(root, "delegation.json"),
      ])
    ).toBe(0);
    expect(configureHumanDelegation).toHaveBeenCalledWith(
      "/repository",
      {
        allowedSpecialistIds: ["frontend"],
        delegatedContextScopes: [{ kind: "file", path: "src/login.ts" }],
        maxAgentInvocations: 2,
        expiresAt: "2027-01-01T00:00:00.000Z",
      },
      undefined
    );
    expect(await runGovernanceCli(["revoke", "/repository"])).toBe(0);
    expect(configureHumanDelegation).toHaveBeenCalledWith(
      "/repository",
      null,
      undefined
    );
  });
});
