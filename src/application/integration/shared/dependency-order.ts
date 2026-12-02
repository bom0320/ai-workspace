export function orderByDependencies<T>(
  entries: readonly T[],
  id: (entry: T) => string,
  dependencies: (entry: T) => readonly string[]
) {
  const ordered: T[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const index = new Map(entries.map((entry) => [id(entry), entry]));
  const visit = (entry: T) => {
    const key = id(entry);
    if (visited.has(key)) return;
    if (visiting.has(key)) throw new Error("Circular integration dependency.");
    visiting.add(key);
    for (const dependency of dependencies(entry)) {
      const source = index.get(dependency);
      if (!source) throw new Error("Missing integration dependency.");
      visit(source);
    }
    visiting.delete(key);
    visited.add(key);
    ordered.push(entry);
  };
  entries.forEach(visit);
  return ordered;
}
