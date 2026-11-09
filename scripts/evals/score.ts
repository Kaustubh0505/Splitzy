export function releaseGate(
  rows: { id: string; run: number; pass?: boolean }[],
  split: string,
  runs: number,
  ids: string[],
  partial: boolean,
) {
  if (
    split !== "heldout" ||
    runs !== 3 ||
    partial ||
    ids.length !== 40 ||
    new Set(ids).size !== 40 ||
    rows.length !== 120
  )
    return false;
  const expected = new Set(
    ids.flatMap((id) => [1, 2, 3].map((run) => `${id}:${run}`)),
  );
  const actual = new Set(rows.map((row) => `${row.id}:${row.run}`));
  return (
    actual.size === 120 &&
    [...actual].every((key) => expected.has(key)) &&
    rows.filter((row) => row.pass).length >= 114
  );
}
