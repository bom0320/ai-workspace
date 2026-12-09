import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

it.each([
  ["governance", "approve", "proposal.json"],
  ["decision", ".", "Review UI", "README.md"],
  ["staffing", ".", "goal.json"],
  ["plan", ".", "Clarify README"],
  ["execute", "task.json", "."],
  [".", "Old positional syntax"],
])(
  "rejects retired commands or positional arguments in the CLI process %j",
  (...args) => {
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", "src/cli/cli.ts", ...args],
      { encoding: "utf8", timeout: 15_000 }
    );
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      args[0] === "governance"
        ? "Governance command failed"
        : "organization --help"
    );
  },
  20_000
);

it("provides an Organization CLI entry point and requires a Goal and repository", () => {
  const invoke = (...args: string[]) =>
    spawnSync(
      process.execPath,
      ["--import", "tsx", "src/cli/cli.ts", "organization", ...args],
      { encoding: "utf8", timeout: 15_000 }
    );
  const help = invoke("--help");
  expect(help.status).toBe(0);
  expect(help.stdout).toContain(
    "organization --repo <path> --goal <objective>"
  );
  const missing = invoke("--repo", ".");
  expect(missing.status).toBe(1);
  expect(missing.stderr).toContain("--goal <objective>");
  const nonInteractive = invoke("--repo", ".", "--goal", "Inspect README");
  expect(nonInteractive.status).toBe(1);
  expect(nonInteractive.stderr).toContain("requires an interactive terminal");
}, 20_000);

it("requires a real terminal for the default interactive Organization command", () => {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli/cli.ts"],
    { encoding: "utf8" }
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("requires an interactive terminal");
});
