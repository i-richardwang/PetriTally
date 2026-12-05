import { ConflictError, NotFoundError, ValidationError } from "../errors";

export class SampleModelMismatchError extends ValidationError {
  readonly code = "sample_model_mismatch";
}
export class DatasetImportInvalidError extends ValidationError {
  readonly code = "dataset_import_invalid";
}

export class DatasetManifestTooLargeError extends ValidationError {
  readonly code = "dataset_manifest_too_large";
}
export class CorpusNotFoundError extends NotFoundError {
  readonly code = "corpus_not_found";
}
export class TagConflictError extends ConflictError {
  readonly code = "tag_conflict";
}
export class SplitLockedError extends ConflictError {
  readonly code = "sample_split_locked";
}
