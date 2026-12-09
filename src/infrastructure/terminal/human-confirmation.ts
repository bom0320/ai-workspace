import { randomUUID } from "node:crypto";
import { closeSync, openSync, readSync, writeSync } from "node:fs";
import { isatty } from "node:tty";

// Opaque, process-local, single-use confirmation from the controlling terminal.
// Serialized objects and booleans cannot substitute for this receipt.
export type HumanConfirmation = Readonly<{ token: string }>;
const receipts = new WeakMap<
  HumanConfirmation,
  { binding: string; uid: number; confirmedAt: string; id: string }
>();

export function sanitizeTerminalText(text: string): string {
  return text.replace(
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`
  );
}

export function confirmHumanAction(
  binding: string,
  review: string
): HumanConfirmation | null {
  return (
    chooseHumanAction(review, [
      {
        label: "Approve",
        resolve: () => ({ action: null, binding }),
      },
    ])?.receipt ?? null
  );
}

function issueReceipt(binding: string): HumanConfirmation {
  const receipt = Object.freeze({ token: randomUUID() });
  receipts.set(receipt, {
    binding,
    uid: process.getuid!(),
    confirmedAt: new Date().toISOString(),
    id: randomUUID(),
  });
  return receipt;
}

/** Choice and binding are produced in the same controlling-terminal session. */
export function chooseHumanAction<T>(
  review: string,
  choices: readonly {
    label: string;
    resolve: (
      read: (prompt: string) => string | null
    ) => { action: T; binding: string } | null;
  }[]
): { action: T; binding: string; receipt: HumanConfirmation } | null {
  let fd: number | undefined;
  try {
    if (!process.getuid) return null;
    const terminal = openSync("/dev/tty", "r+");
    fd = terminal;
    if (!isatty(terminal)) return null;
    const read = (prompt: string) => {
      writeSync(terminal, sanitizeTerminalText(prompt));
      const bytes = [];
      const byte = Buffer.alloc(1);
      while (
        bytes.length < 4096 &&
        readSync(terminal, byte, 0, 1, null) === 1
      ) {
        if (byte[0] === 10)
          return new TextDecoder("utf-8", { fatal: true })
            .decode(Uint8Array.from(bytes))
            .trim();
        bytes.push(byte[0]);
      }
      return null;
    };
    const value = read(`
--- Review ---
${review}
--- Decision ---
${choices.map(({ label }, i) => `  ${i + 1}. ${label}`).join("\n")}
  0. Cancel
Choose a number: `);
    if (!value || !/^[1-9]\d*$/.test(value)) return null;
    const selected = choices[Number(value) - 1]?.resolve(read);
    return selected
      ? { ...selected, receipt: issueReceipt(selected.binding) }
      : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function consumeHumanConfirmation(
  receipt: HumanConfirmation | undefined,
  binding: string
) {
  if (!receipt) return undefined;
  const evidence = receipts.get(receipt);
  receipts.delete(receipt);
  if (evidence?.binding !== binding) return undefined;
  const { binding: _binding, ...record } = evidence;
  return record;
}
