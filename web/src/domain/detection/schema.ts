import { z } from "zod";

import { imageRectangleSchema } from "../images/geometry";
import { imageFrameSchema } from "../images/schema";
import { detectionProducerSchema } from "../inference/schema";
import { classNameSchema } from "../models/classes";

const detectionInstanceSchema = z.strictObject({
  id: z.string().min(1),
  class: classNameSchema,
  bbox: imageRectangleSchema,
  score: z.number().finite().min(0).max(1),
});

export const detectionResultSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    image: imageFrameSchema,
    producer: detectionProducerSchema,
    instances: z.array(detectionInstanceSchema),
  })
  .superRefine((result, context) => {
    const ids = new Set<string>();
    result.instances.forEach((instance, index) => {
      if (ids.has(instance.id)) {
        context.addIssue({
          code: "custom",
          path: ["instances", index, "id"],
          message: `Duplicate instance id: ${instance.id}`,
        });
      }
      ids.add(instance.id);
      const { x, y, width, height } = instance.bbox;
      if (
        x < 0 ||
        y < 0 ||
        x + width > result.image.width ||
        y + height > result.image.height
      ) {
        context.addIssue({
          code: "custom",
          path: ["instances", index, "bbox"],
          message: "Detection bounding box exceeds image bounds",
        });
      }
    });
  });

export type DetectionResult = z.infer<typeof detectionResultSchema>;
