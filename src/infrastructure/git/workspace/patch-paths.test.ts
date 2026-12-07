import { expect, it } from "vitest";
import { getPatchPaths } from "./patch-paths.js";

it("reads both paths of a rename from Git without applying the patch", () => {
  const patch = Buffer.from(
    [
      "diff --git a/old name.txt b/new name.txt",
      "similarity index 100%",
      "rename from old name.txt",
      "rename to new name.txt",
      "",
    ].join("\n")
  );
  expect(getPatchPaths(patch)).toEqual(["new name.txt", "old name.txt"]);
});
