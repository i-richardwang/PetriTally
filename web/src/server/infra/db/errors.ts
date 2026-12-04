// postgres-js reports `constraint_name`; PGlite reports `constraint`.
function isUniqueViolation(error: unknown, constraint: string): boolean {
  const cause = (error as { cause?: unknown } | null)?.cause as
    | { code?: string; constraint?: string; constraint_name?: string }
    | undefined;
  return (
    cause?.code === "23505" &&
    (cause.constraint ?? cause.constraint_name) === constraint
  );
}

export async function refusingUnique<T>(
  constraint: string,
  refusal: () => Error,
  write: () => PromiseLike<T>,
): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (!isUniqueViolation(error, constraint)) throw error;
    throw refusal();
  }
}
