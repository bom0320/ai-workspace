import { realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  resolveAcceptedDeliveryTarget,
  type AcceptedDeliveryInput,
} from "@/application/governance/approval/final-review/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";

export function prepareDeliveryTarget(input: AcceptedDeliveryInput) {
  const resolved = resolveAcceptedDeliveryTarget(input);
  if (resolved.status !== "ready") return resolved;

  const describe = (target: typeof resolved.target) => {
    if (
      createHash("sha256").update(target.patch).digest("hex") !==
      target.artifacts.patchDigest
    )
      throw new Error("Delivery patch digest differs.");
    const { patch: _patch, ...description } = target;
    return description;
  };
  const repositoryIdentity = (root: string) =>
    [root, join(root, ".git")].map((path) => {
      const { dev, ino } = statSync(path);
      return { path: realpathSync(path), dev, ino };
    });
  const identity = governanceDigest(
    repositoryIdentity(resolved.target.repositoryRoot)
  );
  const description = describe(resolved.target);
  const digest = governanceDigest(description);
  return {
    status: "ready",
    description,
    digest,
    revalidate() {
      const current = resolveAcceptedDeliveryTarget(input);
      if (
        current.status !== "ready" ||
        governanceDigest(describe(current.target)) !== digest ||
        governanceDigest(repositoryIdentity(current.target.repositoryRoot)) !==
          identity
      )
        throw new Error("Accepted delivery target changed.");
      return current.target;
    },
  } as const;
}
