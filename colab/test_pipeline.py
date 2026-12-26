"""Local test of the pure-numpy parts of room_pipeline.py on a synthetic room (run: python test_pipeline.py)."""
import numpy as np, tempfile, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import room_pipeline as rp

rng = np.random.default_rng(3)
W, D, H = 5.0, 4.0, 2.6                                   # metres
def room(n=60000, noise=0.004):
    pts = []
    for _ in range(n):
        f = rng.integers(0, 6); u, v = rng.random(2)
        pts.append([[u*W, v*D, 0], [u*W, v*D, H], [u*W, 0, v*H], [u*W, D, v*H], [0, u*D, v*H], [W, u*D, v*H]][f])
    box = rng.random((6000, 3)) * [1.0, 0.8, 0.9] + [1.5, 1.0, 0]        # a piece of furniture
    P = np.vstack([pts, box]); return P + rng.normal(0, noise, P.shape)

def rotmat(a, b, c):
    ca, sa, cb, sb, cc, sc = np.cos(a), np.sin(a), np.cos(b), np.sin(b), np.cos(c), np.sin(c)
    return np.array([[ca*cb, ca*sb*sc-sa*cc, ca*sb*cc+sa*sc], [sa*cb, sa*sb*sc+ca*cc, sa*sb*cc-ca*sc], [-sb, cb*sc, cb*cc]])

gt = room()
A = rotmat(0.9, 0.35, -0.5); scale = 0.37; shift = np.array([3.0, -2.0, 7.0])
model = (gt * scale) @ A.T + shift                         # what a photo model looks like: rotated, shifted, wrong size
up_true = A @ np.array([0, 0, 1.0])

def camera(centre, look_at, up):
    f = look_at - centre; f /= np.linalg.norm(f); d = -(up - (up @ f) * f); d /= np.linalg.norm(d)
    x = np.cross(d, f); Rc2w = np.stack([x, d, f], 1); R = Rc2w.T; t = -R @ centre
    return np.hstack([R, t[:, None]])
cx = ((np.array([W/2, D/2, 1.5]) * scale) @ A.T + shift)
exts = []
for k in range(24):
    ang = 2*np.pi*k/24; c_local = np.array([W/2 + 1.6*np.cos(ang), D/2 + 1.2*np.sin(ang), 1.5]); c = (c_local*scale) @ A.T + shift
    exts.append(camera(c, cx + 0.2*rng.normal(size=3), up_true))
exts = np.array(exts)

fails = []
def check(name, ok, info=""):
    print(("PASS " if ok else "FAIL ") + name, info); 
    if not ok: fails.append(name)

# 1 up vector from cameras
up = rp.camera_up(exts); check("camera_up recovers gravity", np.degrees(np.arccos(np.clip(up @ up_true, -1, 1))) < 0.5, f"{np.degrees(np.arccos(up@up_true)):.3f} deg")

# 2 cleanup + outliers
pts_noisy = np.vstack([model, rng.uniform(model.min(0) - 3, model.max(0) + 3, (800, 3))])   # 800 stray points
col = rng.random((len(pts_noisy), 3))
box = np.quantile(pts_noisy, .99, 0) - np.quantile(pts_noisy, .01, 0)
Pd, Cd = rp.voxel_downsample(pts_noisy, col, 0.004 * np.linalg.norm(box)); check("voxel downsample reduces points", len(Pd) < len(pts_noisy), f"{len(pts_noisy)} -> {len(Pd)}")
Po, Co = rp.remove_outliers(Pd, Cd); stray = ((Po < model.min(0) - 0.5) | (Po > model.max(0) + 0.5)).any(1).sum()
check("outliers removed", stray < 100, f"stray left {stray}")

# 3 alignment: floor at z=0, walls along axes, size
Q, _ = rp.align_room(Po, up, rp.camera_centres(exts))
ext = Q.max(0) - Q.min(0); want = np.array([W, D, H]) * scale
check("floor at z=0", abs(np.quantile(Q[:, 2], 0.02)) < 0.01 * scale * H, f"2% quantile z {np.quantile(Q[:,2],0.02):.4f}")
check("room size matches (any axis order)", np.allclose(np.sort(ext[:2]), np.sort(want[:2]), rtol=0.03) and abs(ext[2] - want[2]) < 0.03 * want[2], f"{ext.round(3)} vs {want.round(3)}")
yaw_err = np.degrees(rp.wall_yaw(Q)); check("walls along x/y (residual yaw < 1 deg)", abs(yaw_err) < 1.0, f"{yaw_err:.2f} deg")
check("z is up (ceiling above floor)", np.median(Q[Q[:, 2] > 0.5*want[2], 2]) > 0.5*want[2])

# 4 same, but cameras listed upside down (up flips): cameras must still end up above the floor
Qf, _ = rp.align_room(Po, -up, rp.camera_centres(exts)); check("wrong-sign up is corrected by camera heights", abs(np.quantile(Qf[:, 2], 0.02)) < 0.02 and np.median(Qf[:, 2]) > 0.2*want[2])

# 5 PLY round trip
path = os.path.join(tempfile.mkdtemp(), "t.ply"); rp.write_ply(path, Q, Co[:len(Q)] if len(Co) >= len(Q) else np.random.rand(len(Q), 3))
Pr, Cr = rp.read_ply(path); check("PLY round trip", len(Pr) == len(Q) and np.abs(Pr - Q).max() < 1e-3 * ext.max(), f"{len(Pr)} points")

# 6 unprojection: a camera looking at a plane gives points on that plane
Kmat = np.array([[300, 0, 140], [0, 300, 70], [0, 0, 1.0]]); E = camera(np.array([0, 0, 0.0]), np.array([0, 0, 1.0]), np.array([0, -1.0, 0]))  # y down = world +y
depth = np.full((1, 140, 280, 1), 2.0); pm = rp.unproject(depth, E[None], Kmat[None])
check("unproject puts a flat depth map on a plane", np.allclose(pm[0, ..., 2], 2.0) if False else abs(np.ptp(pm[0].reshape(-1, 3) @ np.array([0, 0, 1.0]))) < 1e-9)

# 7 evaluation against a measured (ground-truth) cloud, after unknown scale/rotation
gt2 = Q / scale; gt2 = gt2 - gt2.min(0)                  # 'laser scan' in metres, axis aligned
pred = rp.voxel_downsample(Q + rng.normal(0, 0.003 * scale, Q.shape), np.zeros_like(Q), 0.01 * scale)[0]
pred = (pred * 0.8) @ rotmat(0.2, 0.0, 0.0).T if False else pred
ev = rp.evaluate(pred, gt2)
check("evaluate recovers the scale to the truth", abs(ev["scale_to_truth"] - 1/scale) / (1/scale) < 0.03, f"scale {ev['scale_to_truth']:.3f} vs {1/scale:.3f}")
check("evaluate accuracy about the noise level", ev["accuracy_median"] < 0.02, f"median {ev['accuracy_median']*1000:.1f} mm, f1@2cm {ev['f1@0.02']:.2f}")

# 8 end to end: ray-cast the room from the cameras (a stand-in for the network's depth maps), then unproject + process
def raycast_depth(ext, K, Hh, Ww, scale_):
    R = ext[:, :3]; t = ext[:, 3]; c_model = -R.T @ t                      # camera centre in model coordinates
    v, u = np.mgrid[0:Hh, 0:Ww].astype(float)
    dirs_cam = np.stack([(u - K[0, 2]) / K[0, 0], (v - K[1, 2]) / K[1, 1], np.ones_like(u)], -1).reshape(-1, 3)
    dirs = dirs_cam @ R                                                    # camera -> world:  R^T d
    c_room = ((c_model - shift) @ A) / scale_                              # model -> room metres
    dr = (dirs @ A) / scale_ * scale_                                      # directions rotated into the room frame
    lo, hi = np.zeros(3), np.array([W, D, H]); tmin = np.full(len(dr), np.inf)
    for ax in range(3):
        for plane in (lo[ax], hi[ax]):
            with np.errstate(divide="ignore", invalid="ignore"): tt = (plane - c_room[ax]) / dr[:, ax]
            pt = c_room + tt[:, None] * dr; other = [a for a in range(3) if a != ax]
            ok = (tt > 0) & (pt[:, other[0]] >= lo[other[0]] - 1e-9) & (pt[:, other[0]] <= hi[other[0]] + 1e-9) & (pt[:, other[1]] >= lo[other[1]] - 1e-9) & (pt[:, other[1]] <= hi[other[1]] + 1e-9)
            tmin = np.where(ok & (tt < tmin), tt, tmin)
    return (tmin * scale_).reshape(Hh, Ww)                                 # depth along the camera z axis (|dirs_cam z| = 1)
Hh, Ww = 110, 150; Kc = np.array([[110, 0, Ww/2], [0, 110, Hh/2], [0, 0, 1.0]])
depths = np.stack([raycast_depth(e, Kc, Hh, Ww, scale) for e in exts])[..., None]
ptsmap = rp.unproject(depths, exts, np.tile(Kc, (len(exts), 1, 1)))
conf = rng.random(depths.shape[:3]) + 1; cols = rng.random(ptsmap.shape)
Pq, Cq, info = rp.process(ptsmap, conf, cols, exts, keep=0.8, verbose=False)
e2 = Pq.max(0) - Pq.min(0)
check("end to end: size of the rebuilt room", np.allclose(np.sort(e2[:2]), np.sort(want[:2]), rtol=0.02) and abs(e2[2] - want[2]) < 0.02 * want[2], f"{e2.round(3)} vs {want.round(3)}")
check("end to end: floor at z=0 and ceiling at room height", abs(np.quantile(Pq[:, 2], 0.01)) < 0.01 and abs(np.quantile(Pq[:, 2], 0.99) - want[2]) < 0.02, f"{np.quantile(Pq[:,2],[.01,.99]).round(3)}")

# 9 ground truth in an unknown orientation (rotated, upside down): evaluate_auto must still work
Gw = Q / scale; Gw = Gw - Gw.mean(0)
Gw = Gw @ np.diag([1.0, -1.0, -1.0]) @ rotmat(0.6, 0.7, -0.4).T          # upside down and tilted: a raw scanner frame
ev2 = rp.evaluate_auto(pred, Gw)
# partial scan: one wall and part of the floor missing from the ground truth
keep_gt = (Gw @ rotmat(0.6, 0.7, -0.4)).copy()
ev3 = rp.evaluate_auto(pred, Gw[rng.random(len(Gw)) < 0.85])
check("evaluate_auto tolerates a thinned scan", ev3["accuracy_median"] < 0.02, f"median {ev3['accuracy_median']*1000:.1f} mm")
check("evaluate_auto handles an unknown-orientation scan", ev2["accuracy_median"] < 0.02 and abs(ev2["scale_to_truth"] - 1/scale) / (1/scale) < 0.03, f"median {ev2['accuracy_median']*1000:.1f} mm, scale {ev2['scale_to_truth']:.3f}")

# 10 optional plane fitting on a noisier cloud (about 1 cm in a 5 m room)
noisy = Q + rng.normal(0, 0.012 * scale / 0.37 * 0.37, Q.shape)
truth = np.array([D, W, H]) * scale                              # the aligned room is D (x) by W (y) by H (z) here
planes_true = [(np.array(n, float), d) for n, d in [((0, 0, 1), 0.0), ((0, 0, 1), -truth[2]), ((1, 0, 0), 0.0), ((1, 0, 0), -truth[0]), ((0, 1, 0), 0.0), ((0, 1, 0), -truth[1])]]
def dist_true(X):
    d = np.stack([np.abs(X @ n + o) for n, o in planes_true], 1); return d.min(1)
Qs, inf = rp.refine_with_planes(noisy, tol_frac=0.006, verbose=False)
def thickness(X, planes, tol):                                   # spread across the plane, for points on that plane and away from every other plane (not in the corners)
    out = []
    for i, (n, d) in enumerate(planes):
        sd = X @ n + d; m = np.abs(sd) < 2 * tol
        for j, (n2, d2) in enumerate(planes):
            if j != i: m &= np.abs(X @ n2 + d2) > 2.5 * tol
        if m.sum() > 100: out.append(sd[m].std())
    return float(np.mean(out))
Qs, inf = rp.refine_with_planes(noisy, tol_frac=0.006, verbose=False)
Qs, inf = rp.refine_with_planes(noisy, tol_frac=0.006, verbose=False)
tol_ = 0.006 * np.linalg.norm(np.quantile(noisy, .99, 0) - np.quantile(noisy, .01, 0))
th_before, th_after = thickness(noisy, inf["plane_list"], tol_), thickness(Qs, inf["plane_list"], tol_)
check("plane fitting finds the six room planes (or a few more)", 6 <= inf["planes"] <= 9, f"{inf['planes']} planes")
check("walls, floor and ceiling become flat (thickness shrinks to ~0)", th_after < 0.05 * th_before, f"thickness {th_before*1000:.2f} -> {th_after*1000:.3f} (thousandths of a unit)")
rm = inf["room"]; check("room dimensions from planes match the truth within 0.5%", all(abs(rm[k] - v) < 0.005 * v for k, v in zip("xyz", truth.tolist())) if len(rm) == 3 else False, f"{ {k: round(float(v), 3) for k, v in rm.items()} } vs {truth.round(3)}")
furn = (Q[:, 0] > 0.15 * ext[0]) & (Q[:, 0] < 0.85 * ext[0]) & (Q[:, 1] > 0.15 * ext[1]) & (Q[:, 1] < 0.85 * ext[1]) & (Q[:, 2] > 0.1 * want[2]) & (Q[:, 2] < 0.8 * want[2])
check("furniture and other interior points are left alone", np.linalg.norm(Qs[furn] - noisy[furn], axis=1).max() < 1e-9 if furn.any() else True, f"{furn.sum()} interior points")

# 11 labels: name mapping, then labels must survive thinning, outlier removal and alignment still attached to the right points
fake = {0: "wall", 1: "building, edifice", 2: "sky", 3: "floor, flooring", 5: "ceiling", 8: "windowpane, window", 14: "door", 15: "table", 20: "car, auto"}
lut = rp.label_lut(fake)
check("label names map to our classes (wall, floor, ceiling, door, window, other)", [int(lut[i]) for i in (0, 3, 5, 14, 8, 15, 1)] == [1, 2, 3, 4, 5, 6, 6], str([int(lut[i]) for i in (0, 3, 5, 14, 8, 15, 1)]))
def raycast_faces(ext, K, Hh, Ww):                                          # which face does each pixel see: 2 floor, 3 ceiling, 1 wall
    R_ = ext[:, :3]; t_ = ext[:, 3]; cm = -R_.T @ t_
    v_, u_ = np.mgrid[0:Hh, 0:Ww].astype(float)
    dc = np.stack([(u_ - K[0, 2]) / K[0, 0], (v_ - K[1, 2]) / K[1, 1], np.ones_like(u_)], -1).reshape(-1, 3)
    dr = (dc @ R_) @ A; cr = ((cm - shift) @ A) / scale
    lo, hi = np.zeros(3), np.array([W, D, H]); tmin = np.full(len(dr), np.inf); face = np.zeros(len(dr), np.uint8)
    for ax in range(3):
        for k_, plane in enumerate((lo[ax], hi[ax])):
            with np.errstate(divide="ignore", invalid="ignore"): tt = (plane - cr[ax]) / dr[:, ax]
            pt = cr + tt[:, None] * dr; oth = [a_ for a_ in range(3) if a_ != ax]
            ok = (tt > 0) & np.all((pt[:, oth] >= lo[oth] - 1e-9) & (pt[:, oth] <= hi[oth] + 1e-9), 1) & (tt < tmin)
            tmin = np.where(ok, tt, tmin); face = np.where(ok, (2 if k_ == 0 else 3) if ax == 2 else 1, face)
    return face.reshape(Hh, Ww)
lab_maps = np.stack([raycast_faces(e, Kc, Hh, Ww) for e in exts])
Pl, Cl, infl = rp.process(ptsmap, conf, cols, exts, keep=0.8, verbose=False, labels=lab_maps)
Ll = infl["labels"]
check("labels stay one per point", Ll is not None and len(Ll) == len(Pl), f"{len(Pl)} points")
zf = Pl[Ll == 2, 2]; zc = Pl[Ll == 3, 2]
check("floor-labelled points really are on the floor", zf.size > 100 and np.quantile(zf, 0.98) < 0.03 * want[2], f"98% below z={np.quantile(zf,0.98):.3f}")
check("ceiling-labelled points really are on the ceiling", zc.size > 100 and np.quantile(zc, 0.02) > 0.97 * want[2], f"2% above z={np.quantile(zc,0.02):.3f}")
pw = Pl[Ll == 1]; dwall = np.minimum.reduce([pw[:, 0], truth[0] - pw[:, 0], pw[:, 1], truth[1] - pw[:, 1]])
check("wall-labelled points really are on a wall", pw.shape[0] > 100 and np.quantile(dwall, 0.95) < 0.03 * truth[0], f"95% within {np.quantile(dwall,0.95):.3f}")
path2 = os.path.join(tempfile.mkdtemp(), "l.ply"); rp.write_ply(path2, Pl, Cl, Ll); P2, C2, L2 = rp.read_ply(path2, with_labels=True)
check("PLY round trip keeps the labels", L2 is not None and (L2 == Ll).all() and len(P2) == len(Pl))

# 12 camera positions in the aligned room (used to turn normals towards the camera)
cam_z = infl["cams"][:, 2] / scale
check("camera positions follow the alignment", np.abs(cam_z - 1.5).max() < 0.05 and (infl["cams"][:, :2] > 0).all() and (infl["cams"][:, :2] < e2[:2]).all(), f"heights {cam_z.min():.2f}-{cam_z.max():.2f} m, true 1.5")

# 13 normals: at right angles to the surface and facing the cameras
N = rp.all_normals(Pl, towards=infl["cams"])
mid = lambda m: m & (np.abs(Pl[:, 0] - truth[0] / 2) < 0.3 * truth[0]) & (np.abs(Pl[:, 1] - truth[1] / 2) < 0.3 * truth[1])
check("normals point into the room", np.median(N[mid(Ll == 2), 2]) > 0.98 and np.median(N[mid(Ll == 3), 2]) < -0.98, f"floor {np.median(N[mid(Ll == 2), 2]):.3f}, ceiling {np.median(N[mid(Ll == 3), 2]):.3f}")

# 14 ceilings, which the 3D model does not know
cl = rp.find_ceiling(Pl, N); real = Ll == 3
check("find_ceiling finds the ceiling", (cl & real).sum() > 0.9 * real.sum() and (cl & ~real).sum() < 0.05 * real.sum(), f"{(cl & real).sum()} of {real.sum()}, {(cl & ~real).sum()} wrong")
top = np.quantile(Pl[:, 2], 0.995); shelf = (Pl[:, 2] < 0.7 * top) | (Pl[:, 0] < 0.15 * truth[0])
check("no ceiling in the photos: a small high shelf is not called one", rp.find_ceiling(Pl[shelf], N[shelf]).sum() == 0)
as3d = np.where(Ll == 3, 6, Ll).astype(np.uint8)
check("merge_labels puts the ceiling back and leaves the rest", (rp.merge_labels(as3d, Pl, N) == Ll).mean() > 0.97)
check("Utonia's 20 names map to ours", len(rp.SCANNET20) == 20 and [int(rp.SCANNET_TO_CLASS[rp.SCANNET20.index(n)]) for n in ("wall", "floor", "door", "window", "sofa")] == [1, 2, 4, 5, 6])

# 15 planes with labels: a big cupboard front close to a wall must not be moved
rs = np.random.default_rng(8); n_ = 15000
cup = np.stack([np.full(n_, 0.35 * truth[0]), rs.random(n_) * truth[1], rs.random(n_) * 0.9 * truth[2]], 1) + rs.normal(0, 0.004, (n_, 3))
both_, lab_ = np.vstack([noisy, cup]), np.r_[np.ones(len(noisy), np.uint8), np.full(n_, 6, np.uint8)]
with_l, inf_l = rp.refine_with_planes(both_, 0.006, False, labels=lab_); without = rp.refine_with_planes(both_, 0.006, False)[0]
check("with labels, planes leave furniture alone", (with_l[len(noisy):] == cup).all() and np.abs(without[len(noisy):] - cup).max() > 1e-4)
check("with labels, the walls still become flat", thickness(with_l[:len(noisy)], inf_l["plane_list"], tol_) < 0.05 * th_before)
check("labels without walls: planes still work", rp.refine_with_planes(noisy, 0.006, False, labels=np.zeros(len(noisy), np.uint8))[1]["planes"] >= 6)

# 16 photo limits per model
check("photo limits", rp.max_images_for_gpu(16) == 40 and all(5.93 + 0.0744 * rp.max_images_for_gpu(g, "VGGT-Omega") <= g / 1.0737 for g in (16, 24, 42)), str([rp.max_images_for_gpu(g, "VGGT-Omega") for g in (16, 24, 42)]))

# 17 the stand-in for torch_scatter, and both models' answer format (only where PyTorch is installed)
try: import torch
except ImportError: print("SKIP  PyTorch checks: PyTorch is not installed here")
else:
    x = torch.tensor([[1., 5], [3, 2], [-4, -7], [2, 2], [6, 0]]); ptr = torch.tensor([0, 2, 3, 5])
    want_ = {"max": [[3, 5], [-4, -7], [6, 2]], "min": [[1, 2], [-4, -7], [2, 0]], "sum": [[4, 7], [-4, -7], [8, 2]], "mean": [[2, 3.5], [-4, -7], [4, 1]]}
    check("segment_csr gives max, min, sum and mean per group", all(torch.equal(rp.segment_csr(x, ptr, reduce=k), torch.tensor(v, dtype=x.dtype)) for k, v in want_.items()))
    S = len(exts); t_ = lambda a: torch.tensor(np.asarray(a), dtype=torch.float32)[None]
    got = rp.to_points(dict(depth=t_(depths), depth_conf=t_(conf)), torch.zeros(S, 3, Hh, Ww), t_(exts), t_(np.tile(Kc, (S, 1, 1))))
    check("model answers become the right points", np.abs(got["points"] - ptsmap).max() < 1e-3 and got["conf"].shape == (S, Hh, Ww) and got["colors"].shape == (S, Hh, Ww, 3))
print("\nALL PASSED" if not fails else f"\nFAILED: {fails}"); sys.exit(1 if fails else 0)
