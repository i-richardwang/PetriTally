import type { DetectionResult } from "../detection/schema";
import { boxAround } from "./geometry";

export function makeResult(
  detections: { id: number; x: number; y: number }[],
  {
    digest = "0".repeat(64),
    dishRadius = 2000,
    width = 4000,
    height = 3000,
  } = {},
): DetectionResult {
  const image = { digest, width, height };
  const side = dishRadius * 0.025;
  return {
    schemaVersion: 1,
    image,
    producer: {
      modelVersionId: "test.yolo-v1",
      artifactDigest: "a".repeat(64),
      runtime: {
        fingerprint: "b".repeat(64),
      },
    },
    instances: detections.flatMap((detection) => {
      const bbox = boxAround(detection, side, image);
      return bbox
        ? [
            {
              id: String(detection.id),
              class: "ungerminated",
              bbox,
              score: 0.9,
            },
          ]
        : [];
    }),
  };
}
