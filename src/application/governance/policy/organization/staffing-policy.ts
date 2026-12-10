export const organizationStaffingPolicy = {
  rules: {
    limits: {
      maxFilesPerRequest: 64,
      maxTotalFiles: 128,
      maxContextBytes: 1024 * 1024,
      maxFileTreeEntries: 4096,
    },
    maxAgentInvocations: 10,
    maxTotalAnalysisInvocations: 20,
    maxRefinementRounds: 3,
  },
  defaults: {
    limits: {
      maxFilesPerRequest: 16,
      maxTotalFiles: 16,
      maxFileBytes: 65536,
      maxContextBytes: 262144,
      maxFileTreeEntries: 128,
    },
    maxAgentInvocations: 2,
    analysis: {
      maxTotalAnalysisInvocations: 3,
      maxRefinementRounds: 1,
    },
  },
} as const;
