// Tripod calibration: how much to add to a reading so that it starts at the turning axis of the tripod. All lengths in mm.
// The laser points at marks along a straight wall. For a mark at x: (reading + offset)^2 = depth^2 + (x - foot)^2.
// A small sideways offset between beam and axis only changes "depth", so it cannot disturb the answer.
const solve = (A, b) => {   // Gaussian elimination, also returns the inverse
  const n = b.length, M = A.map((r, i) => [...r, ...r.map((_, j) => +(i === j)), b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i; for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k;
    if (Math.abs(M[p][i]) < 1e-12) return null;
    [M[i], M[p]] = [M[p], M[i]]; const d = M[i][i]; M[i] = M[i].map(v => v / d);
    for (let k = 0; k < n; k++) if (k !== i) { const f = M[k][i]; M[k] = M[k].map((v, j) => v - f * M[i][j]); }
  }
  return { x: M.map(r => r.at(-1)), inv: M.map(r => r.slice(n, 2 * n)) };
};
const normal = (rows, ys) => { const n = rows[0].length, A = Array.from({ length: n }, () => Array(n).fill(0)), b = Array(n).fill(0); rows.forEach((r, k) => r.forEach((v, i) => { b[i] += v * ys[k]; r.forEach((u, j) => A[i][j] += v * u); })); return solve(A, b); };

// shots: [{x, r}] = position along the wall and reading. noise = expected random error of one mark, as the laser sees it.
export function fitWall(shots, noise = 1.5) {
  if (shots.length < 5) return { error: 'Measure at least 5 marks.' };
  const S = 1000, X = shots.map(s => s.x / S), R = shots.map(s => s.r / S), mid = X.reduce((a, v) => a + v, 0) / X.length;
  // r^2 - x^2 is linear in r, x and 1: a direct first answer, then least squares on the readings themselves.
  const first = normal(shots.map((_, i) => [R[i], X[i] - mid, 1]), R.map((r, i) => r * r - (X[i] - mid) ** 2));
  let off = first ? -first.x[0] / 2 : 0, foot = first ? -first.x[1] / 2 : 0, depth = Math.sqrt(Math.max(.01, first ? first.x[2] + off * off - foot * foot : Math.min(...R) ** 2));
  if (!(Math.abs(off) < 1)) { off = 0; foot = X[R.indexOf(Math.min(...R))] - mid; depth = Math.min(...R); }
  let last;
  for (let k = 0; k < 60; k++) {
    const rows = [], res = [];
    X.forEach((x, i) => { const u = x - mid - foot, h = Math.hypot(depth, u); rows.push([-1, -u / h, depth / h]); res.push(R[i] - (h - off)); });
    last = normal(rows, res); if (!last) break;
    off += last.x[0]; foot += last.x[1]; depth += last.x[2];
    if (Math.max(...last.x.map(Math.abs)) < 1e-10) break;
  }
  if (!last || ![off, foot, depth].every(Number.isFinite) || depth <= 0) return { error: 'These readings do not fit a straight wall. Check the marks and the readings.' };
  const res = X.map((x, i) => (R[i] + off - Math.hypot(depth, x - mid - foot)) * S), rms = Math.sqrt(res.reduce((a, v) => a + v * v, 0) / (res.length - 3));
  const ang = X.map(x => Math.atan2(x - mid - foot, depth) * 180 / Math.PI);
  return { offset: off * S, depth: depth * S, foot: (foot + mid) * S, res, rms, sigma: Math.sqrt(last.inv[0][0]) * Math.max(noise, rms), left: -Math.min(...ang), right: Math.max(...ang) };
}

// Two facing walls: width = first + second + 2 x offset, when the tripod is turned half a turn in between.
// rounds: [[first, second], ...]. Wherever the tripod stands the sum must be the same, so gap shows an aiming mistake.
export function fitFacing(width, rounds, noise = 1.5) {
  const sums = rounds.map(([a, b]) => a + b), mean = sums.reduce((a, v) => a + v, 0) / sums.length;
  return { offset: (width - mean) / 2, sigma: noise * Math.sqrt(1 + 2 / sums.length) / 2, gap: Math.max(...sums) - Math.min(...sums), rounds: sums.length };
}

// Both tests together: the more certain one counts more. They must agree, or something was measured wrong.
export function combine(a, b) {
  if (!a || !b) return { ...(a || b), agree: true };
  const u = 1 / a.sigma ** 2, v = 1 / b.sigma ** 2, gap = a.offset - b.offset;
  return { offset: (a.offset * u + b.offset * v) / (u + v), sigma: 1 / Math.sqrt(u + v), gap, agree: Math.abs(gap) <= Math.max(4, 3 * Math.hypot(a.sigma, b.sigma)) };
}

// The mark that spoils a poor fit: the one whose removal helps most. Returns its index, or -1 when no single mark stands out.
export function suspect(shots, noise = 1.5) {
  const all = fitWall(shots, noise); if (all.error || all.rms <= 2 * noise || shots.length < 6) return -1;
  const rms = shots.map((_, i) => fitWall(shots.filter((_, k) => k !== i), noise).rms ?? Infinity), low = Math.min(...rms);
  return low < all.rms / 2 ? rms.indexOf(low) : -1;
}
