// A deterministic grade: pass or a content-free failure code.
export type Grade = { pass: boolean; code: string };

export const PASS: r<Grade> = { pass: true, code: "ok" };

export function failed(code: string): Grade {
  return { pass: false, code };
}

// One graded case: deterministic grades (undefined when a grader does not apply) and
// judge scores in 0..1.
export type CaseScores = {
  grades: Record<string, Grade | undefined>;
  scores: Record<string, number>;
};

// Metrics are reported to six decimals, so thresholds compare without float noise.
export function rounded(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function addTo(
  totals: wr<Map<string, { sum: number; count: number }>>,
  name: string,
  value: number,
) {
  const total = totals.get(name) ?? { sum: 0, count: 0 };
  totals.set(name, { sum: total.sum + value, count: total.count + 1 });
}

// Each grade becomes a pass rate over the cases it applies to; each score becomes a mean.
export function aggregate(
  cases: r<readonly CaseScores[]>,
): Record<string, number> {
  const totals = new Map<string, { sum: number; count: number }>();
  for (const item of cases) {
    for (const [name, grade] of Object.entries(item.grades))
      if (grade !== undefined) addTo(totals, name, grade.pass ? 1 : 0);
    for (const [name, score] of Object.entries(item.scores))
      addTo(totals, name, score);
  }
  return Object.fromEntries(
    [...totals].map(([name, total]) => [
      name,
      rounded(total.sum / total.count),
    ]),
  );
}
