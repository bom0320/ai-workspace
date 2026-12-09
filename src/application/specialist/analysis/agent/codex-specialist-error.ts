export const codexSpecialistFailureReasons = [
  "timeout",
  "process-error",
  "nonzero-exit",
  "malformed-json",
  "invalid-schema",
] as const;

export class CodexSpecialistError extends Error {
  constructor(
    readonly reason: (typeof codexSpecialistFailureReasons)[number],
    message: string
  ) {
    super(message);
  }

  get stage(): "validation" | "execution" {
    return this.reason === "malformed-json" || this.reason === "invalid-schema"
      ? "validation"
      : "execution";
  }
}
