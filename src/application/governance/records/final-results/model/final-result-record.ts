import { z } from "zod";
import { repositorySnapshotSchema } from "@/contracts/repository/snapshot.js";
import {
  integrationArtifactSchema,
  pathOverlapSchema,
} from "../../work-items/model/work-item-integration.js";

const id = z.string().min(1);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const workItemResultReference = z.strictObject({
  workItemId: id,
  status: z.enum(["read-integrated", "write-integrated"]),
  digest,
});
const subject = {
  planId: digest,
  snapshot: repositorySnapshotSchema,
  workItemResults: z.array(workItemResultReference).min(1),
};
export const finalResultSchema = z.discriminatedUnion("status", [
  z.strictObject({ ...subject, status: z.literal("read-integrated") }),
  z.strictObject({
    ...subject,
    status: z.literal("write-integrated"),
    artifacts: integrationArtifactSchema,
    changedPaths: z.array(id).min(1),
    pathOverlaps: z.array(pathOverlapSchema).optional(),
  }),
]);
export const finalResultRecordSchema = z.strictObject({
  delegationId: id,
  approvalBinding: digest,
  result: finalResultSchema,
  digest,
});
export type FinalResult = z.infer<typeof finalResultSchema>;
export type FinalResultRecord = z.infer<typeof finalResultRecordSchema>;
export type WorkItemResultReference = z.infer<typeof workItemResultReference>;
