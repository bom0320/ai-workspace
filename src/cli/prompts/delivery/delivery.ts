import { isCancel, text } from "@clack/prompts";

export async function askCommitMessage(): Promise<string> {
  const message = await text({ message: "Commit message" });
  return isCancel(message) ? "" : message;
}
