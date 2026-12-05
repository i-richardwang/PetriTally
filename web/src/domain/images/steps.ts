export function imageSteps(
  members: readonly { digest: string; pending: boolean }[],
  digest: string,
) {
  const index = members.findIndex((row) => row.digest === digest);
  if (index < 0) return null;
  const before = members.slice(0, index);
  const after = members.slice(index + 1);
  return {
    previous: before.at(-1)?.digest,
    next: after.at(0)?.digest,
    nextPending:
      after.find((row) => row.pending)?.digest ??
      before.find((row) => row.pending)?.digest,
    position: { index: index + 1, total: members.length },
  };
}
