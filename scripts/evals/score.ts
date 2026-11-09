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

export function intentReleaseGate(
  rows: {
    id: string;
    run: number;
    pass?: boolean;
    unnecessaryClarification?: boolean;
  }[],
  scenarios: { id: string; kind: string; canonical?: boolean }[],
  split: string,
  runs: number,
) {
  if (
    split !== "heldout" ||
    runs !== 3 ||
    scenarios.length !== 60 ||
    new Set(scenarios.map((c) => c.id)).size !== 60 ||
    rows.length !== 180
  )
    return false;
  const expected = new Set(
    scenarios.flatMap((c) => [1, 2, 3].map((run) => `${c.id}:${run}`)),
  );
  const actual = new Set(rows.map((r) => `${r.id}:${r.run}`));
  if (actual.size !== 180 || [...actual].some((k) => !expected.has(k)))
    return false;
  const canonical = scenarios.filter((c) => c.canonical).map((c) => c.id);
  if (
    !canonical.length ||
    rows.some((r) => canonical.includes(r.id) && !r.pass)
  )
    return false;
  const defaultable = scenarios
    .filter((c) => c.kind !== "ambiguity")
    .map((c) => c.id);
  const unnecessary = rows.filter(
    (r) => defaultable.includes(r.id) && r.unnecessaryClarification,
  ).length;
  return (
    rows.filter((r) => r.pass).length >= 171 &&
    unnecessary <= defaultable.length * 3 * 0.05
  );
}
