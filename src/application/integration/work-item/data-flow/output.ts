export type {
  FinalResult,
  WorkItemResultReference,
} from "@/application/governance/index.js";
import type { FinalResult } from "@/application/governance/index.js";
import type {
  IntegrationFailure,
  PatchConflict,
} from "../../shared/integrate-patches.js";

export type WorkItemIntegrationOutput =
  | FinalResult
  | { status: "pending"; planId: string; missingWorkItemIds: string[] }
  | {
      status: "failed";
      planId: string;
      failure: IntegrationFailure;
      conflict?: PatchConflict;
    };
