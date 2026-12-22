"""Find which photos belong together (overlap) without comparing every pair, and pick a good subset of each group.

Idea (probe, merge, merge the edges):
  1. Take a photo, probe batches of 10 other photos until one overlaps it -> they become a small segment.
  2. A segment is represented by a few photos at its edges (the two ends of its match chain, plus a random one).
  3. Probe other segments' edges the same way; as soon as an edge pair matches, the two segments merge. Repeat until nothing merges.
Probing order is by a cheap look-alike score (tiny thumbnails): photos that overlap usually look alike, so the first
10 probes usually hit. With no scores, probing is random.
Needs numpy only; the photo matching itself (OpenCV SIFT) is separate (PhotoMatcher).
"""
import numpy as np
from collections import deque

# ------------------------------------------------------------------ the grouping logic (no images, no OpenCV)
def group_photos(n, match, desc=None, probe=10, reps=3, seed=0, seed_batches=3, max_rounds=400, rescue_below=25, call_cap=None):
    """match(i, j) -> number of agreeing feature matches (0 = no overlap). desc: (n, d) array of look-alike descriptors, or None.
    Returns dict(groups=[list of photo indices in chain order], loners=[...], calls=int, edges={(i,j): score})."""
    rng = np.random.default_rng(seed)
    parent = list(range(n)); tested = {}; edges = {}; adj = [set() for _ in range(n)]; calls = [0]

    def find(x):
        while parent[x] != x: parent[x] = parent[parent[x]]; x = parent[x]
        return x
    def test(i, j):
        k = (i, j) if i < j else (j, i)
        if k in tested: return tested[k]
        calls[0] += 1; s = int(match(i, j)); tested[k] = s
        if s > 0: edges[k] = s; adj[i].add(j); adj[j].add(i)
        return s
    def union(i, j):
        ri, rj = find(i), find(j)
        if ri != rj: parent[rj] = ri
    def ranked(i, pool):
        pool = np.asarray(pool, dtype=int)
        if len(pool) == 0: return pool
        if desc is None: return rng.permutation(pool)
        d = np.linalg.norm(desc[pool] - desc[i], axis=1) + 1e-9 * rng.random(len(pool))
        return pool[np.argsort(d)]

    # --- step 1: every photo that has no partner yet probes batches of `probe` candidates until one matches
    for a in rng.permutation(n):
        if adj[a]: continue
        cand = ranked(a, [b for b in range(n) if b != a and ((min(a, b), max(a, b)) not in tested)])
        for bi, s in enumerate(range(0, len(cand), probe)):
            hit = False
            for b in cand[s:s + probe]:
                if test(a, int(b)) > 0: union(a, int(b)); hit = True; break
            if hit or bi + 1 >= seed_batches: break

    def members():
        g = {}
        for i in range(n): g.setdefault(find(i), []).append(i)
        return g
    def bfs(src, allowed):
        dist = {src: 0}; q = deque([src])
        while q:
            u = q.popleft()
            for v in adj[u]:
                if v in allowed and v not in dist: dist[v] = dist[u] + 1; q.append(v)
        return dist
    def ends(mem):                       # the two ends of the segment (double sweep), plus random others
        allowed = set(mem); d0 = bfs(mem[0], allowed); u = max(d0, key=d0.get); d1 = bfs(u, allowed); v = max(d1, key=d1.get)
        out = [u] if u == v else [u, v]
        rest = [m for m in mem if m not in out]
        if rest and len(out) < reps: out += list(rng.choice(rest, min(len(rest), reps - len(out)), replace=False))
        return [int(x) for x in out]

    # --- step 2: merge segments. The "edge" between two segments is the pair of photos, one from each, that look most alike:
    #     those are the ones most likely to overlap, wherever they sit in their segments. Test a few; the first match merges.
    D = None
    if desc is not None:
        sq = (desc ** 2).sum(1); D = np.sqrt(np.maximum(sq[:, None] + sq[None, :] - 2 * desc @ desc.T, 0))
    def candidate_pairs(mem, outside):
        if D is not None:
            sub = D[np.ix_(mem, outside)]; best = sub.min(0); arg = sub.argmin(0)
            return [(mem[int(arg[k])], int(outside[k])) for k in np.argsort(best)]
        a = rng.choice(mem, size=min(len(mem) * len(outside), 400)); b = rng.choice(outside, size=len(a))
        return [(int(x), int(y)) for x, y in zip(a, b)]
    def merge_pass(budget):
        merged = False
        roots = list(members())
        for r in rng.permutation(roots):
            root = find(int(r)); mem = [m for m in range(n) if find(m) == root]; outside = np.array([o for o in range(n) if find(o) != root])
            if len(outside) == 0: break
            used = 0
            for a, b in candidate_pairs(mem, outside):
                k = (a, b) if a < b else (b, a)
                if k in tested: continue
                used += 1
                if test(a, b) > 0: union(a, b); merged = True; break
                if used >= budget: break
        return merged
    cap = call_cap if call_cap is not None else 8 * n          # never spend more than this many comparisons in total
    for _ in range(max_rounds):
        if len(members()) <= 1 or calls[0] >= cap: break
        before = calls[0]; merged = merge_pass(probe)
        if not merged and calls[0] == before: break              # nothing left worth trying

    # --- step 3: with only a few segments left, look harder at every pair of them
    if 1 < len(members()) <= rescue_below:
        for _ in range(3):
            if not merge_pass(probe * 3): break

    groups, loners = [], []
    for r, mem in members().items():
        if len(mem) == 1: loners.append(mem[0]); continue
        allowed = set(mem); d0 = bfs(mem[0], allowed); u = max(d0, key=d0.get); hop = bfs(u, allowed)
        groups.append(sorted(mem, key=lambda m: (hop.get(m, 1e9), m)))              # ordered along the overlap chain
    groups.sort(key=len, reverse=True)
    return dict(groups=groups, loners=sorted(loners), calls=calls[0], edges=edges)

def pick_along_chain(order, budget):
    """Evenly spaced along the chain, always keeping both ends."""
    if len(order) <= budget: return list(order)
    idx = np.unique(np.linspace(0, len(order) - 1, budget).round().astype(int))
    return [order[i] for i in idx]

# ------------------------------------------------------------------ real photos: SIFT matching and thumbnails (OpenCV)
class PhotoMatcher:
    def __init__(self, paths, max_side=640, min_inliers=15, ratio=0.8, nfeatures=2000, ransac_px=3.0):
        import cv2
        self.cv2, self.paths, self.max_side, self.min_inliers, self.ratio = cv2, list(paths), max_side, min_inliers, ratio
        self.sift = cv2.SIFT_create(nfeatures=nfeatures, contrastThreshold=0.02); self.cache = {}; self.matcher = cv2.BFMatcher(cv2.NORM_L2)
        self.clahe = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8, 8)); self.ransac_px = ransac_px
        self.thumbs = None
    def _gray(self, i):
        cv2 = self.cv2; im = cv2.imread(self.paths[i], cv2.IMREAD_GRAYSCALE)
        s = self.max_side / max(im.shape); return cv2.resize(im, None, fx=s, fy=s, interpolation=cv2.INTER_AREA) if s < 1 else im
    def feats(self, i):
        if i not in self.cache:
            kp, ds = self.sift.detectAndCompute(self.clahe.apply(self._gray(i)), None)   # contrast boost: plain painted walls otherwise give almost no keypoints
            self.cache[i] = (np.float32([k.pt for k in kp]) if kp else np.zeros((0, 2), np.float32), ds)
        return self.cache[i]
    def match(self, i, j):
        (pi, di), (pj, dj) = self.feats(i), self.feats(j)
        if di is None or dj is None or len(di) < 10 or len(dj) < 10: return 0
        good = [m for m, n in self.matcher.knnMatch(di, dj, k=2) if m.distance < self.ratio * n.distance]
        if len(good) < self.min_inliers: return 0
        a = pi[[m.queryIdx for m in good]]; b = pj[[m.trainIdx for m in good]]
        F, mask = self.cv2.findFundamentalMat(a, b, self.cv2.FM_RANSAC, self.ransac_px, 0.99)
        k = int(mask.sum()) if mask is not None else 0
        return k if k >= self.min_inliers else 0
    def descriptors(self):
        """Tiny normalised thumbnails: overlapping photos tend to look alike, so these order the probing."""
        cv2 = self.cv2; out = []
        for i in range(len(self.paths)):
            t = cv2.resize(self._gray(i), (16, 12), interpolation=cv2.INTER_AREA).astype(np.float32).ravel()
            out.append((t - t.mean()) / (t.std() + 1e-6))
        return np.array(out)

def plan_photos(paths, budget=40, probe=10, min_inliers=15, seed=0, effort=8, verbose=True):
    """paths -> groups of photos that overlap, each cut down to `budget` photos along their chain.
    Returns dict(groups=[[paths in order]], loners=[paths], all_sizes=[...], calls=int)."""
    pm = PhotoMatcher(paths, min_inliers=min_inliers)
    r = group_photos(len(paths), pm.match, desc=pm.descriptors(), probe=probe, seed=seed, call_cap=effort * len(paths))
    groups = [[paths[i] for i in pick_along_chain(g, budget)] for g in r["groups"]]
    sc = sorted(r["edges"].values()); out = dict(groups=groups, loners=[paths[i] for i in r["loners"]], all_sizes=[len(g) for g in r["groups"]], calls=r["calls"], n_matches=len(sc), median_matches=int(np.median(sc)) if sc else 0)
    if verbose:
        n = len(paths); print(f"overlaps found between {out['n_matches']} pairs of photos (median {out['median_matches']} agreeing keypoints)")
        print(f"{n} photos: {len(groups)} group(s) of {out['all_sizes']} photos, {len(out['loners'])} photo(s) that match nothing; {r['calls']} comparisons instead of {n*(n-1)//2}")
    return out
