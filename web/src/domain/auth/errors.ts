import { ConflictError, NotFoundError } from "../errors";

export class UserNotFoundError extends NotFoundError {
  readonly code = "user_not_found";
}

// Raised when an action would leave no active admin or targets the acting admin's own account.
export class UserAccountConflictError extends ConflictError {
  readonly code = "user_account_conflict";
}

export class ApiKeyNotFoundError extends NotFoundError {
  readonly code = "api_key_not_found";
}

export class McpClientNotFoundError extends NotFoundError {
  readonly code = "mcp_client_not_found";
}
