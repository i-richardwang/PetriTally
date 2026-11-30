import { ConflictError } from "../errors";

export class AnnotationConflictError extends ConflictError {
  readonly code = "annotation_conflict";
  constructor(message = "The annotation changed after this draft was opened") {
    super(message);
  }
}
