import { StateSchema } from "@langchain/langgraph";
import { z } from "zod";
import { goalSpecSchema } from "@/contracts/goal.js";
import type { PhaseAOutcome } from "./phase-a/index.js";
import type { PhaseBOutcome } from "./phase-b/index.js";
import type { OrganizationOutcome } from "./contracts/organization-outcome.js";
import { phaseBHandoffSchema } from "./contracts/phase-handoff.js";

export const developmentOrganizationInput = new StateSchema({
  goal: goalSpecSchema,
  repositoryPath: z.string().min(1),
});

export const developmentOrganizationState = new StateSchema({
  ...developmentOrganizationInput.fields,
  outcome: z.custom<OrganizationOutcome>().optional(),
  phaseA: z.custom<PhaseAOutcome>().optional(),
  handoff: z.lazy(() => phaseBHandoffSchema).optional(),
  phaseB: z.custom<PhaseBOutcome>().optional(),
  startedAt: z.number().optional(),
  phaseAEndedAt: z.number().optional(),
  phaseBStartedAt: z.number().optional(),
  termination: z.custom<OrganizationOutcome["termination"]>().optional(),
});

export type DevelopmentOrganizationState =
  typeof developmentOrganizationState.State;
