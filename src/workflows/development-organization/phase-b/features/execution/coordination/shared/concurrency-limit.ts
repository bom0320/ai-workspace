export function createConcurrencyLimit(maxConcurrentRuns: number) {
  let active = 0;
  const waiting: (() => void)[] = [];

  return async function run<T>(operation: () => Promise<T>): Promise<T> {
    if (active < maxConcurrentRuns) active++;
    else await new Promise<void>((resume) => waiting.push(resume));
    try {
      return await operation();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}
