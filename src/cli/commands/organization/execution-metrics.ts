type TaskEvent = {
  id: string;
  name: string;
  interrupts: readonly unknown[];
  input?: unknown;
};

export function createExecutionMetrics() {
  const human = {
    reviews: 0,
    confirmationAttempts: 0,
    confirmed: 0,
    waitMs: 0,
  };
  const stages: Record<string, { observedRuns: number; elapsedMs: number }> =
    {};

  async function timed<T>(interact: () => T | Promise<T>): Promise<T> {
    const started = performance.now();
    try {
      return await interact();
    } finally {
      human.waitMs += performance.now() - started;
    }
  }

  return {
    review<T>(interact: () => T | Promise<T>) {
      human.reviews++;
      return timed(interact);
    },
    confirm<T>(interact: () => T | null) {
      return timed(() => {
        human.confirmationAttempts++;
        const receipt = interact();
        if (receipt) human.confirmed++;
        return receipt;
      });
    },
    observeAdvance() {
      const opened = new Map<string, number>();
      return (namespace: string[], event: TaskEvent) => {
        if (!namespace.length) return;
        if ("input" in event) {
          opened.set(event.id, performance.now());
          return;
        }
        const start = opened.get(event.id);
        if (start === undefined || event.interrupts.length > 0) return;
        opened.delete(event.id);
        const key = `${namespace[0].split(":")[0]}/${event.name}`;
        const entry = (stages[key] ??= { observedRuns: 0, elapsedMs: 0 });
        entry.observedRuns++;
        entry.elapsedMs += performance.now() - start;
      };
    },
    snapshot() {
      return {
        human: { ...human, waitMs: Math.round(human.waitMs) },
        stages: Object.fromEntries(
          Object.entries(stages).map(([name, value]) => [
            name,
            { ...value, elapsedMs: Math.round(value.elapsedMs) },
          ])
        ),
      };
    },
  };
}

export type ExecutionMetrics = ReturnType<
  ReturnType<typeof createExecutionMetrics>["snapshot"]
>;
