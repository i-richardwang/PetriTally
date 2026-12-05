import { MAX_MODEL_WEIGHTS_BYTES } from "../../../domain/models/transfer";
import { classifyAgentFailure } from "../../agent/public";
import { apiKeyPrincipal } from "../../auth/public";
import { uploadModelWeights } from "../../models/public";
import { agentFailureResponse } from "./agent";
import { exactLengthBody } from "./upload-body";

export async function serveModelWeightsUpload(
  uploadId: string,
  request: Request,
): Promise<Response> {
  if (!(await apiKeyPrincipal(request, "models")))
    return agentFailureResponse("unauthorized", "A models API key is required");
  try {
    const bytes = await exactLengthBody(request, MAX_MODEL_WEIGHTS_BYTES);
    if (bytes instanceof Response) return bytes;
    await uploadModelWeights(uploadId, bytes);
    return Response.json({ uploadId });
  } catch (error) {
    const { code, message } = classifyAgentFailure(
      error,
      "Upload model weights",
    );
    return agentFailureResponse(code, message);
  }
}
