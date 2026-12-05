import { type SQLWrapper, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { modelVersions } from "../infra/db/schema";

interface MembershipSource {
  modelId: SQLWrapper;
  source: SQLWrapper;
  sourceDatasetSnapshotId: SQLWrapper;
}
function trainingMembership(version: MembershipSource) {
  const dataset = sql`${version.source}->'provenance'->'dataset'`;
  return {
    digests: sql`${dataset}->'trainDigests'`,
    snapshots: sql`select snap.id from dataset_snapshots snap where snap.model_id=${version.modelId}
      and (snap.id=${version.sourceDatasetSnapshotId} or snap.id=${dataset}->>'snapshotId')`,
  };
}
export function unknownTrainingMembership(version: MembershipSource) {
  const { digests, snapshots } = trainingMembership(version);
  return sql`(${version.source}->>'kind'='import' and ${digests} is null and not exists (${snapshots}))`;
}
function trainedOn(version: MembershipSource, digest: SQLWrapper) {
  const { digests, snapshots } = trainingMembership(version);
  return sql`(coalesce(${digests} ? ${digest},false) or exists (select 1 from dataset_snapshot_images used
      where used.image_id=${digest} and used.split='train' and used.snapshot_id in (${snapshots})))`;
}
const candidate = alias(modelVersions, "c");
const current = alias(modelVersions, "current");

// Both inference demand and version scoring use the same live ground truth.
export const validationBenchmark = sql`
  select c.id as candidate_id, m.id as model_id, m.current_version_id, m.classes,
         s.image_id, s.filename, a.tally
  from model_versions c
  join models m on m.id=c.model_id
  left join model_versions current on current.id=m.current_version_id
  join model_samples s on s.model_id=m.id and s.split='val'
  join annotations a on a.model_id=m.id and a.image_id=s.image_id and a.complete
  where m.current_version_id is distinct from c.id
    and not ${trainedOn(candidate, sql`s.image_id`)}
    and not ${trainedOn(current, sql`s.image_id`)}
`;
