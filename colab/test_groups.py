"""Tests of the photo grouping: (1) the logic with a match oracle, (2) real SIFT matching on synthetic photos (needs OpenCV)."""
import numpy as np, os, sys, tempfile
sys.path.insert(0, os.path.dirname(__file__))
import photo_groups as pg

fails = []
def check(name, ok, info=""):
    print(("PASS " if ok else "FAIL ") + name, info)
    if not ok: fails.append(name)

# ---------------------------------------------------------------- 1. logic with a match oracle
def scenario(seed, sizes, kinds, reach=2, miss=0.0, noise=0.05):
    rng = np.random.default_rng(seed); items = []                     # (scene, position, kind, scene size)
    for sc, (m, kd) in enumerate(zip(sizes, kinds)): items += [(sc, p, kd, m) for p in range(m)]
    items = [items[k] for k in rng.permutation(len(items))]            # shuffled file order
    def match(i, j):
        a, b = items[i], items[j]
        if a[0] != b[0]: return 0
        d = abs(a[1] - b[1]); d = min(d, a[3] - d) if a[2] == "loop" else d
        if d > reach: return 0
        if miss and np.random.default_rng(hash((min(i, j), max(i, j), seed)) % 2**32).random() < miss: return 0
        return 100 - 10 * d
    desc = np.array([[a[1] / 10.0 + rng.normal(0, noise), a[0] * 50.0] for a in items])      # look-alike score = position + noise
    return items, match, desc

def ideal_components(n, match):                                        # what comparing every pair would give
    par = list(range(n))
    def f(x):
        while par[x] != x: par[x] = par[par[x]]; x = par[x]
        return x
    for i in range(n):
        for j in range(i + 1, n):
            if match(i, j) > 0: par[f(i)] = f(j)
    g = {}
    for i in range(n): g.setdefault(f(i), set()).add(i)
    return list(g.values())

def partition_of(res, n):
    out = [set(g) for g in res["groups"]] + [{i} for i in res["loners"]]
    assert sum(len(x) for x in out) == n; return out

def refines(found, ideal):                                             # every found group lies inside one ideal component (no wrong merges)
    return all(any(g <= c for c in ideal) for g in found)

sizes, kinds = [150, 80, 1, 1, 1], ["path", "loop", "path", "path", "path"]
items, match, desc = scenario(5, sizes, kinds); n = len(items); allp = n * (n - 1) // 2
ideal = ideal_components(n, match); res = pg.group_photos(n, match, desc=desc, seed=1); found = partition_of(res, n)
check("good look-alike scores, all matches seen: exactly the true scenes", sorted(map(len, found)) == sorted(map(len, ideal)) and refines(found, ideal),
      f"groups {[len(g) for g in res['groups']]}, loners {len(res['loners'])}, {res['calls']} of {allp} comparisons ({100*res['calls']/allp:.1f}%)")
check("... using under 8% of all pairs", res["calls"] < 0.08 * allp)

for miss in (0.15, 0.3):
    items, match, desc = scenario(5, sizes, kinds, miss=miss); ideal = ideal_components(n, match)
    res = pg.group_photos(n, match, desc=desc, seed=1); found = partition_of(res, n)
    check(f"{int(miss*100)}% of true overlaps missed by the matcher: never merges different scenes" + (", at most 2 extra splits" if miss <= 0.15 else ""), refines(found, ideal) and (miss > 0.15 or len(found) <= len(ideal) + 2),
          f"best possible {sorted(map(len, ideal), reverse=True)[:5]}, found {sorted(map(len, found), reverse=True)[:6]}, {100*res['calls']/allp:.1f}% of pairs")

for noise in (0.1, 0.3):
    items, match, desc = scenario(5, sizes, kinds, noise=noise); ideal = ideal_components(n, match)
    res = pg.group_photos(n, match, desc=desc, seed=1); found = partition_of(res, n)
    check(f"poor look-alike scores ({noise*10:.0f} positions of noise): still never merges different scenes (may split)", refines(found, ideal),
          f"{len(found)} pieces instead of {len(ideal)}, {100*res['calls']/allp:.1f}% of pairs")

items, match, desc = scenario(5, sizes, kinds); res = pg.group_photos(n, match, desc=None, seed=1); found = partition_of(res, n); ideal = ideal_components(n, match)
check("no look-alike scores (pure random probing): never merges different scenes, but needs many more comparisons", refines(found, ideal),
      f"{100*res['calls']/allp:.0f}% of pairs, {len(found)} pieces instead of {len(ideal)}")

items, match, desc = scenario(9, [300], ["path"]); res = pg.group_photos(len(items), match, desc=desc, seed=2); allp = len(items) * (len(items) - 1) // 2
check("a 300-photo walk is one group using about 5% of all pairs", len(res["groups"]) == 1 and len(res["groups"][0]) == 300 and res["calls"] < 0.06 * allp, f"{res['calls']} of {allp} ({100*res['calls']/allp:.1f}%)")

items, match, desc = scenario(3, [120], ["path"]); res = pg.group_photos(len(items), match, desc=desc, seed=0); g = res["groups"][0]
pos = [items[i][1] for i in g]; jumps = sum(1 for a, b in zip(pos, pos[1:]) if abs(a - b) > 6)
check("returned order follows the walk", jumps <= 3, f"{jumps} big jumps in {len(g)} photos")
sel = pg.pick_along_chain(g, 30); ps = sorted(items[i][1] for i in sel)
check("a subset keeps both ends and is evenly spread", ps[0] <= 3 and ps[-1] >= 116 and max(np.diff(ps)) <= 8, f"{len(sel)} photos, gaps up to {max(np.diff(ps))}")

# ---------------------------------------------------------------- 2. real SIFT matching on synthetic photos
try:
    import cv2
except ImportError:
    cv2 = None; print("SKIP real-photo test (no OpenCV)")
if cv2 is not None:
    rng = np.random.default_rng(11)
    def scene_image(seed, w=3200, h=1800):
        r = np.random.default_rng(seed); img = np.zeros((h, w), np.float32)
        for sc, amp in ((4, 1.0), (16, 0.7), (48, 0.5)):
            small = r.random((h // sc + 2, w // sc + 2)).astype(np.float32); img += amp * cv2.resize(small, (w, h), interpolation=cv2.INTER_CUBIC)
        for _ in range(250):
            x, y, ww, hh = r.integers(0, w - 80), r.integers(0, h - 80), r.integers(20, 120), r.integers(20, 120); img[y:y+hh, x:x+ww] += r.random() - .5
        img = (255 * (img - img.min()) / (img.max() - img.min())).astype(np.uint8)
        return cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    def photo(scene, cx, cy, ang, zoom, w=640, h=480):
        M = cv2.getRotationMatrix2D((cx, cy), ang, zoom); M[0, 2] += w / 2 - cx; M[1, 2] += h / 2 - cy
        return cv2.warpAffine(scene, M, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    d = tempfile.mkdtemp(); paths = []; truth = []
    for sc, (seed, count) in enumerate(((1, 36), (2, 30))):                      # two different 'rooms'
        S = scene_image(seed)
        for k in range(count):
            cx = 500 + k * (2200 / count) + rng.normal(0, 15); cy = 900 + 250 * np.sin(k / 4.0)
            paths.append((photo(S, cx, cy, rng.normal(0, 3), 1 + rng.normal(0, .04)), sc, k))
    for k in range(2): paths.append((photo(scene_image(100 + k), 1500, 900, 0, 1), 9 + k, 0))   # two photos from elsewhere
    order = rng.permutation(len(paths)); files = []
    for idx, o in enumerate(order):
        im, sc, k = paths[o]; fp = os.path.join(d, f"IMG_{idx:04d}.jpg"); cv2.imwrite(fp, im, [cv2.IMWRITE_JPEG_QUALITY, 90]); files.append(fp); truth.append(sc)
    import time; t0 = time.time(); r = pg.plan_photos(files, budget=20, verbose=True); dt = time.time() - t0
    gs = [{truth[files.index(p)] for p in g} for g in r["groups"]]
    check("real photos: two rooms found, none mixed", sorted(len(g) for g in gs) == [1, 1] and {next(iter(g)) for g in gs} == {0, 1} if len(gs) == 2 else all(len(g) == 1 for g in gs) and len(gs) >= 2, f"groups {r['all_sizes']}")
    check("real photos: the two stray photos are reported as matching nothing", len(r["loners"]) == 2 and {truth[files.index(p)] for p in r["loners"]} == {9, 10}, f"{len(r['loners'])} loners")
    check("real photos: far fewer than all pairs compared", r["calls"] < 0.5 * len(files) * (len(files) - 1) / 2, f"{r['calls']} of {len(files)*(len(files)-1)//2}, {dt:.0f}s")
    check("each group is cut to the budget", all(len(g) <= 20 for g in r["groups"]), str([len(g) for g in r["groups"]]))


# ---------------------------------------------------------------- 3. hard photos: flat, low-contrast "painted walls", exposure changes, blur
if cv2 is not None:
    rng = np.random.default_rng(3)
    def flat_scene(seed, w=3200, h=1800, contrast=0.18):
        r = np.random.default_rng(seed); img = np.zeros((h, w), np.float32)
        for sc, a_ in ((6, 1.0), (24, 0.8), (80, 0.5)):
            small = r.random((h // sc + 2, w // sc + 2)).astype(np.float32); img += a_ * cv2.resize(small, (w, h), interpolation=cv2.INTER_CUBIC)
        img = (img - img.min()) / (img.max() - img.min()); img = 0.5 + contrast * (img - 0.5)
        return cv2.cvtColor((255 * img).astype(np.uint8), cv2.COLOR_GRAY2BGR)
    def hard_photo(S, cx, cy, ang, zoom, bright, w=640, h=480):
        M = cv2.getRotationMatrix2D((cx, cy), ang, zoom); M[0, 2] += w / 2 - cx; M[1, 2] += h / 2 - cy
        im = cv2.warpAffine(S, M, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT).astype(np.float32)
        return np.clip(cv2.GaussianBlur(im, (0, 0), 1.2) * bright + rng.normal(0, 2, im.shape), 0, 255).astype(np.uint8)
    d2 = tempfile.mkdtemp(); items = []
    for sc, (seed, count) in enumerate(((7, 17), (8, 14))):
        S = flat_scene(seed)
        for k in range(count):
            items.append((hard_photo(S, 500 + k * (2200 / count) + rng.normal(0, 20), 900 + 250 * np.sin(k / 3), rng.normal(0, 6), 1 + rng.normal(0, .06), 1 + rng.normal(0, .12)), sc))
    for k in range(2): items.append((hard_photo(flat_scene(50 + k), 1500, 900, 0, 1, 1), 9 + k))
    files2, truth2 = [], []
    for idx, o in enumerate(rng.permutation(len(items))):
        fp = os.path.join(d2, f"IMG_{idx:04d}.jpg"); cv2.imwrite(fp, items[o][0], [cv2.IMWRITE_JPEG_QUALITY, 80]); files2.append(fp); truth2.append(items[o][1])
    r2 = pg.plan_photos(files2, budget=30, verbose=True)
    gs2 = [{truth2[files2.index(p)] for p in g} for g in r2["groups"]]
    check("flat low-contrast photos with exposure changes: two rooms found, none mixed", sorted(r2["all_sizes"]) == [14, 17] and all(len(g) == 1 for g in gs2), f"groups {r2['all_sizes']}, loners {len(r2['loners'])}")
    check("... and the two strays are not linked to anything", len(r2["loners"]) == 2 and {truth2[files2.index(p)] for p in r2["loners"]} == {9, 10})

print("\nALL PASSED" if not fails else f"\nFAILED: {fails}"); sys.exit(1 if fails else 0)
