import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { runOrganization } from "./commands/organization/index.js";
import { runGovernanceCli } from "./commands/governance/index.js";

export async function runCli(args: string[]): Promise<number> {
  if (args[0] === "governance") return runGovernanceCli(args.slice(1));
  if (args.length === 0) return runOrganization([]);
  if (args[0] === "organization") return runOrganization(args.slice(1));
  console.error(
    "Use governance <command> for policy administration or organization --help to run Development Organization."
  );
  return 1;
}

const isEntryPoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntryPoint) {
  runCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
