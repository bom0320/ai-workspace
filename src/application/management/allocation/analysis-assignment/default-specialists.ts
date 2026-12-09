import type { staffingSpecialistSchema } from "@/contracts/governance/staffing-system-policy.js";
import type { z } from "zod";

export const defaultOrganizationSpecialists = [
  {
    id: "generalist",
    role: "Software development and verification",
    objective:
      "Analyze the supplied evidence and deliver work within the Human goal and approved scope.",
    authority: { repositoryAccess: "read", shellExecution: false },
  },
] as const satisfies readonly z.infer<typeof staffingSpecialistSchema>[];
