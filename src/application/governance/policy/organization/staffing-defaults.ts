export const staffingDefaults = {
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
} as const;
