import sharp from "sharp";

import { createWorkGate } from "../../lib/async/work";

sharp.concurrency(2);

/** Serializes Sharp image processing to bound peak memory across ingestion and crop preparation. */
export const processImage = createWorkGate(1);
