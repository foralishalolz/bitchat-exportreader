// Use the two boundaries as markers only. Train and evaluate on intervening complete calendar days.
const day = 86400000;
export type Day = { d: string; qty: number };
const mean = (a: number[]) => a.reduce((v, n) => v + n, 0) / a.length;
export function activityOutlook(s: { days: Day[]; first: string; last: string; partial: number }) {
  const empty: Day[] = [];
  if (!s.first || !s.last) return { history: empty, reason: "Import dated conversations to see activity." };
  const end = Date.parse(s.last),
    n = Math.min(84, Math.round((end - Date.parse(s.first)) / day) - 1);
  const dates = (i: number) => new Date(end + i * day).toISOString().slice(0, 10);
  const counts = new Map(s.days.map((x) => [x.d, x.qty]));
  const history = Array.from({ length: n }, (_, i) => ({
    d: dates(i - n),
    qty: counts.get(dates(i - n)) || 0,
  }));
  if (s.partial) return { history, reason: "Finish partial imports to generate an outlook." };
  if (n < 58 || history.filter((d) => d.qty > 0).length < 14 || !history.slice(-14).some((d) => d.qty))
    return {
      history,
      reason:
        "Needs 58 interior calendar days, activity on 14 days and some activity within the last 14 complete days.",
    };
  const ys = history.map((d) => d.qty);
  // Simulate the same one-day gap at each forecast origin. No lookahead, even within a week.
  const weekly = (i: number, seasonal: boolean) =>
    Array.from({ length: 7 }, (_, a) => {
      const t = i + 1 + a;
      if (!seasonal) return mean(ys.slice(i - 7, i));
      const prev = t - 7 >= i ? t - 14 : t - 7;
      return mean([ys[prev], ys[prev - 7], ys[prev - 14], ys[prev - 21]]);
    });
  const score = (i: number, seasonal: boolean) =>
    weekly(i, seasonal).map((q, j) => Math.abs(q - ys[i + 1 + j]));
  const errors = (start: number, seasonal: boolean) => [
    ...score(start, seasonal),
    ...score(start + 7, seasonal),
  ];
  // Hold out the last two weeks. The prior two weeks select the method.
  const seasonal = mean(errors(n - 30, true)) < mean(errors(n - 30, false));
  const mae = mean(errors(n - 15, seasonal)),
    baseline = mean(errors(n - 15, false));
  const outlook = weekly(n, seasonal).map((q, i) => ({ qty: Math.round(q), d: dates(i + 1) }));
  return {
    history,
    outlook,
    mae,
    baseline,
    method: seasonal ? "Prior four matching weekdays" : "Trailing seven-day average",
    total: outlook.reduce((sum, d) => sum + d.qty, 0),
  };
}
