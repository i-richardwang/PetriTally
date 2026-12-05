import { sql } from "drizzle-orm";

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
    and not exists (
      select 1 from dataset_snapshot_images used
      where used.image_id=s.image_id and used.split='train'
        and used.snapshot_id in (c.source_dataset_snapshot_id,current.source_dataset_snapshot_id)
    )
    and not exists (
      select 1 from jsonb_array_elements_text(coalesce(c.source->'provenance'->'dataset'->'trainDigests', '[]'::jsonb)) as d(digest)
      where d.digest = s.image_id
    )
    and not exists (
      select 1 from jsonb_array_elements_text(coalesce(current.source->'provenance'->'dataset'->'trainDigests', '[]'::jsonb)) as d(digest)
      where d.digest = s.image_id
    )
`;
