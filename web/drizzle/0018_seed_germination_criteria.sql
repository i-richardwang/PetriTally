-- Unify the default seed germination criteria into the model's stored
-- instructions so every client and pre-authorization hash shares one source of
-- truth. Deployments whose seed-detector instructions match the unmodified
-- four-state default receive the refined criteria (and the 0017 trigger revokes
-- any active grant pinned to the older hash); customized instructions stay
-- untouched.
UPDATE "models"
SET "annotation" = jsonb_set("annotation", '{instructions}', to_jsonb('Identify the object, then its state, then its box. Box every visible seed
separately, whatever its state, and give each box one of four states. A seed is
germinated when a radicle or shoot has visibly broken through its coat, or when
it shows discernible swollen, plump, globular, or clustered developing tissue,
including early development (a long sprout is not required; roundness,
whiteness, or size alone is insufficient), and stays germinated whatever becomes
of it. A seed that has not germinated is empty when its coat holds no embryo,
flat or hollow with nothing filling it (paleness or translucence alone is
insufficient); dead when its embryo has visibly died, darkened, collapsed, or is
rotting; and ungerminated otherwise (identifiable ordinary seed morphology
without discernible growth). Mark a box uncertain when its state, outline, or
count cannot be told from the pixels; draw no box where a seed is more likely
absent. Enclose the complete visible seed body tightly together with any
radicle, shoot, or developing tissue belonging to it, keeping pale or thin coats
and tips before minimizing background. Seeds include opaque brown/gold, thin,
elongated, and pale yellow/translucent bodies with a coherent outline; exclude
paper fibers, folds, glare, and debris. Separate distinguishable touching seeds
at different angles; their rectangles may overlap naturally. Do not force an
expected count or mechanically shrink, expand, or pad boxes.'::text))
WHERE "id" = 'seed-detector' AND md5("annotation"->>'instructions') = '52595859facd56c733d4014262304104';
