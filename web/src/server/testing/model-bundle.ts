import type { ModelArea } from "../../domain/models/area";
import type { ModelBundle } from "../../domain/models/bundle";
import type { TrainingRecipe } from "../../domain/training/schema";
import { contentDigest } from "../infra/digest";

export function trainingBundle(
  weights: Uint8Array,
  publication: {
    training: TrainingRecipe;
    inference: {
      confidence: number;
      imageSize: number;
      maxDetections: number;
      endToEnd: boolean;
    };
    validation: ModelBundle["validation"];
  },
  classes: string[],
  snapshotId: string,
  area: ModelArea = "image",
): ModelBundle {
  const { confidence, imageSize, maxDetections, endToEnd } =
    publication.inference;
  return {
    schemaVersion: 1,
    classes,
    weights: { digest: contentDigest(weights), bytes: weights.byteLength },
    inference: {
      area,
      confidence,
      imageSize,
      maxDetections,
      endToEnd,
    },
    training: publication.training,
    validation: publication.validation,
    provenance: {
      corpus: { fingerprint: null, snapshotId, description: "Test snapshot" },
      selectedEpoch: null,
      codeRevision: null,
      effectiveParameters: publication.training.parameters,
    },
  };
}

export function completionFrom(bundle: ModelBundle) {
  return {
    weights: bundle.weights,
    inference: bundle.inference,
    validation: bundle.validation,
    selectedEpoch: bundle.provenance.selectedEpoch,
  };
}
