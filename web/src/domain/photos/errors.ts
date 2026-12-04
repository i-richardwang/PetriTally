import { NotFoundError } from "../errors";

/** Also raised for batches owned by another account to avoid leaking existence. */
export class PhotoBatchNotFoundError extends NotFoundError {
  readonly code = "photo_batch_not_found";
}
