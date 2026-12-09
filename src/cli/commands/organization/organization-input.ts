import { realpathSync } from "node:fs";
import { parseArgs } from "node:util";
import { goalSpecSchema } from "@/contracts/goal.js";

export const organizationUsage =
  "organization --repo <path> --goal <objective> [--constraint <text>] [--analysis-path <file>] [--share-path <file>] [--allow-write-proposal] [--deliver]";

export function parseOrganizationOptions(args: string[]) {
  return parseArgs({
    args,
    options: {
      repo: { type: "string" },
      goal: { type: "string" },
      constraint: { type: "string", multiple: true },
      "analysis-path": { type: "string", multiple: true },
      "allow-write-proposal": { type: "boolean" },
      "share-path": { type: "string", multiple: true },
      deliver: { type: "boolean" },
      help: { type: "boolean" },
    },
  }).values;
}

export function readOrganizationInput(
  values: ReturnType<typeof parseOrganizationOptions>
) {
  if (!values.repo || !values.goal?.trim())
    throw new Error("Organization requires a repository and Goal.");
  const repositoryPath = realpathSync(values.repo);
  return {
    repositoryPath,
    goal: goalSpecSchema.parse({
      targetRepository: repositoryPath,
      objective: values.goal,
      constraints: values.constraint,
    }),
    sharePaths: values["share-path"],
    analysisPaths: values["analysis-path"] ?? values["share-path"],
    allowWriteProposal: values["allow-write-proposal"] ?? false,
  };
}

export type OrganizationInput = Pick<
  ReturnType<typeof readOrganizationInput>,
  "repositoryPath" | "goal" | "sharePaths"
> & {
  analysisPaths?: string[];
  allowWriteProposal?: boolean;
  expectedStaffingPolicyDigest?: string;
};
