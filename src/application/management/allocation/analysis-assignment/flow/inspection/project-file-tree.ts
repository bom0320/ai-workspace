import type { StaffingContext } from "../../protocol/context.js";
import { byteLength } from "./context-policy.js";

type TreeEntry = { path: string; directory: boolean };

export function directoryEntries(files: string[], prefix = ""): TreeEntry[] {
  const entries = new Map<string, TreeEntry>();
  for (const path of files) {
    const slash = path.indexOf("/", prefix.length);
    const directory = slash !== -1;
    const child = directory ? path.slice(0, slash) : path;
    entries.set(child, { path: child, directory });
  }
  return [...entries.values()].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0
  );
}

export function projectFileTree(
  context: StaffingContext,
  entries: TreeEntry[],
  page?: { offset: number; directory?: string; query?: string }
): StaffingContext {
  const { maxFileTreeEntries, maxContextBytes } = context.limits;
  const upperBound = Math.min(maxFileTreeEntries, entries.length);
  const project = (count: number): StaffingContext => {
    const prefix = entries.slice(0, count);
    const hasMore = count < entries.length || !page;
    return {
      ...context,
      repository: {
        ...context.repository,
        fileTree: prefix
          .filter((entry) => !entry.directory)
          .map(({ path }) => path),
        discovery: {
          directories: prefix
            .filter((entry) => entry.directory)
            .map(({ path }) => path),
          hasMore,
          ...(page?.directory !== undefined && { directory: page.directory }),
          ...(page?.query !== undefined && { query: page.query }),
          ...(page && hasMore && { nextOffset: page.offset + count }),
        },
      },
    };
  };

  const fits = (candidate: StaffingContext) =>
    byteLength(candidate) <= maxContextBytes;
  const largest = project(upperBound);
  if (fits(largest) && (upperBound > 0 || entries.length === 0)) return largest;
  if (upperBound === 0 || !fits(project(1)))
    throw new Error(
      "Staffing Context cannot fit a discovery entry within its limits."
    );

  // The full page was tested first. Partial pages retain the continuation field.
  let low = 1;
  let high = upperBound - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(project(middle))) low = middle;
    else high = middle - 1;
  }
  return project(low);
}
