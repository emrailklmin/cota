"""Photos of a room -> clean, floor-aligned 3D point cloud (PLY).

Colab-only part: run_vggt() (needs a GPU and the VGGT model).
Everything else is plain numpy/scipy and is tested on a synthetic room (colab/test_pipeline.py).
"""
import glob, os, time
import numpy as np
from scipy.spatial import cKDTree

# ---------------------------------------------------------------- getting files in (zip / 7z / tar / folder, from a link or Drive)
def fetch_and_extract(src, dest):
    """`src` = folder, archive file (.zip .7z .tar .tar.gz), or an http(s) link to an archive. Returns the folder with the files."""
    import shutil, tarfile, urllib.request, zipfile
    if os.path.isdir(src): return src
    os.makedirs(dest, exist_ok=True)
    if src.startswith(("http://", "https://", "file://")):
        name = os.path.basename(src.split("?")[0]) or "download.bin"
        path = os.path.join(dest, name)
        print("downloading", name)
        req = urllib.request.Request(src, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req) as r, open(path, "wb") as f: shutil.copyfileobj(r, f)
    else:
        if not os.path.exists(src): raise FileNotFoundError(f"{src} not found (is Google Drive mounted?)")
        path = src
    low = path.lower()
    if low.endswith(".7z"):
        try: import py7zr
        except ImportError:
            subprocess_run = __import__("subprocess").check_call; subprocess_run(["pip", "install", "-q", "py7zr"]); import py7zr
        with py7zr.SevenZipFile(path) as z: z.extractall(dest)
    elif low.endswith(".zip"): zipfile.ZipFile(path).extractall(dest)
    elif low.endswith((".tar", ".tar.gz", ".tgz")): tarfile.open(path).extractall(dest)
    else: shutil.copy(path, dest)                                       # a single file
    return dest

def find_files(folder, exts):
    exts = tuple(e.lower() for e in exts)
    return sorted(os.path.join(r, f) for r, _, fs in os.walk(folder) for f in fs if f.lower().endswith(exts))

# ---------------------------------------------------------------- photos
def list_photos(folder):
    exts = ("*.jpg", "*.jpeg", "*.png", "*.heic", "*.JPG", "*.JPEG", "*.PNG", "*.HEIC")
    paths = sorted({p for e in exts for p in glob.glob(os.path.join(folder, "**", e), recursive=True)})
    return paths

def prep_photos(paths, out_dir, max_side=1280):
    """Fix phone rotation (EXIF), turn portrait photos to landscape (the model crops portrait ones), shrink, save as JPEG."""
    from PIL import Image, ImageOps
    try:
        import pillow_heif; pillow_heif.register_heif_opener()
    except Exception:
        pass
    os.makedirs(out_dir, exist_ok=True); out = []
    for i, p in enumerate(paths):
        try:
            im = ImageOps.exif_transpose(Image.open(p)).convert("RGB")
        except Exception as e:
            print("skipped", os.path.basename(p), e); continue
        if im.height > im.width:                       # a rotated camera is still a valid camera
            im = im.transpose(Image.ROTATE_90)
        s = max_side / max(im.size)
        if s < 1: im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
        q = os.path.join(out_dir, f"{i:04d}.jpg"); im.save(q, quality=93); out.append(q)
    return out

def pick_subset(paths, n):
    if len(paths) <= n: return paths
    idx = np.linspace(0, len(paths) - 1, n).round().astype(int)
    return [paths[i] for i in idx]

def max_images_for_gpu(mem_gb):
    """Rough rule: about 2.5 photos per GB of GPU memory (a 16 GB T4 managed about 40 in one report)."""
    return int(max(8, min(150, 2.5 * mem_gb)))

# ---------------------------------------------------------------- the model (GPU)
def run_vggt(paths, model_id="facebook/VGGT-1B"):
    import torch
    from vggt.models.vggt import VGGT
    from vggt.utils.load_fn import load_and_preprocess_images
    from vggt.utils.pose_enc import pose_encoding_to_extri_intri
    dev = "cuda"
    dtype = torch.bfloat16 if torch.cuda.get_device_capability()[0] >= 8 else torch.float16
    t0 = time.time()
    model = VGGT.from_pretrained(model_id).to(dev).eval()
    print(f"model loaded in {time.time()-t0:.0f}s")
    imgs = load_and_preprocess_images(paths).to(dev)                    # (S,3,H,W), 0..1
    t0 = time.time()
    with torch.no_grad(), torch.amp.autocast("cuda", dtype=dtype):
        pred = model(imgs)
    ext, intr = pose_encoding_to_extri_intri(pred["pose_enc"], imgs.shape[-2:])
    ext = ext.squeeze(0).float().cpu().numpy(); intr = intr.squeeze(0).float().cpu().numpy()
    depth = pred["depth"].squeeze(0).float().cpu().numpy()              # (S,H,W,1)
    conf = pred["depth_conf"].squeeze(0).float().cpu().numpy()          # (S,H,W)
    colors = imgs.permute(0, 2, 3, 1).float().cpu().numpy()
    print(f"inference {time.time()-t0:.1f}s for {len(paths)} photos")
    pts = unproject(depth, ext, intr)
    del model, pred, imgs; torch.cuda.empty_cache()
    return dict(points=pts, conf=conf, colors=colors, extrinsic=ext, intrinsic=intr)

def unproject(depth, ext, intr):
    """depth (S,H,W[,1]) + camera (world->cam 3x4, 3x3 intrinsics) -> world points (S,H,W,3). Plain numpy."""
    d = depth[..., 0] if depth.ndim == 4 else depth
    S, H, W = d.shape
    v, u = np.mgrid[0:H, 0:W].astype(np.float64)
    out = np.empty((S, H, W, 3))
    for s in range(S):
        K = intr[s].astype(np.float64); R = ext[s][:, :3].astype(np.float64); t = ext[s][:, 3].astype(np.float64)
        x = (u - K[0, 2]) / K[0, 0] * d[s]; y = (v - K[1, 2]) / K[1, 1] * d[s]
        cam = np.stack([x, y, d[s]], -1).reshape(-1, 3)
        out[s] = ((cam - t) @ R).reshape(H, W, 3)                      # R^T (X_cam - t)
    return out

# ---------------------------------------------------------------- what is each point? (walls, floor, ceiling, doors, windows)
CLASS_NAMES = {0: "unknown", 1: "wall", 2: "floor", 3: "ceiling", 4: "door", 5: "window", 6: "furniture / other"}

def label_lut(id2label):
    """Compact class for every class id of an ADE20K-style segmentation model, found by NAME (so no hard-coded ids)."""
    lut = np.full(max(int(k) for k in id2label) + 1, 6, np.uint8)
    for k, name in id2label.items():
        n = str(name).strip().lower(); first = n.split(",")[0].strip()
        if first == "wall": c = 1
        elif first in ("floor", "flooring"): c = 2
        elif first == "ceiling": c = 3
        elif first in ("door", "double door", "screen door"): c = 4
        elif first in ("windowpane", "window"): c = 5
        else: c = 6
        lut[int(k)] = c
    return lut

def segment_labels(colors, model_id="openmmlab/upernet-convnext-small", batch=4):
    """Label every pixel of every photo (the same pixels the 3D model used). colors: (S,H,W,3) floats 0..1. Returns (S,H,W) uint8."""
    import torch, torch.nn.functional as F
    from PIL import Image
    from transformers import AutoImageProcessor, AutoModelForSemanticSegmentation
    proc = AutoImageProcessor.from_pretrained(model_id)
    model = AutoModelForSemanticSegmentation.from_pretrained(model_id).to("cuda").eval()
    lut = label_lut(model.config.id2label); S, H, W, _ = colors.shape; out = np.zeros((S, H, W), np.uint8)
    for i in range(0, S, batch):
        ims = [Image.fromarray((np.clip(colors[j], 0, 1) * 255).astype(np.uint8)) for j in range(i, min(S, i + batch))]
        inp = proc(images=ims, return_tensors="pt").to("cuda")
        with torch.no_grad(): logits = model(**inp).logits
        seg = F.interpolate(logits, size=(H, W), mode="bilinear", align_corners=False).argmax(1).cpu().numpy()
        out[i:i + len(ims)] = lut[np.clip(seg, 0, len(lut) - 1)]
    del model; torch.cuda.empty_cache()
    return out

# ---------------------------------------------------------------- cloud cleanup
def points_to_cloud(points, conf, colors, keep=0.7, labels=None):
    """Flatten per-photo point maps; keep the most confident fraction."""
    P = points.reshape(-1, 3); C = colors.reshape(-1, 3); w = conf.reshape(-1)
    ok = np.isfinite(P).all(1) & np.isfinite(w)
    thr = np.quantile(w[ok], 1 - keep)
    ok &= w >= thr
    if labels is None: return P[ok], np.clip(C[ok], 0, 1)
    return P[ok], np.clip(C[ok], 0, 1), labels.reshape(-1)[ok]

def voxel_downsample(P, C, voxel, L=None):
    k = np.floor(P / voxel).astype(np.int64)
    k -= k.min(0)
    key = (k[:, 0] * (k[:, 1].max() + 1) + k[:, 1]) * (k[:, 2].max() + 1) + k[:, 2]
    _, inv, cnt = np.unique(key, return_inverse=True, return_counts=True)
    Ps = np.zeros((len(cnt), 3)); Cs = np.zeros((len(cnt), 3))
    np.add.at(Ps, inv, P); np.add.at(Cs, inv, C)
    if L is None: return Ps / cnt[:, None], Cs / cnt[:, None]
    votes = np.zeros((len(cnt), 8), np.int32); np.add.at(votes, (inv, L.astype(np.int64)), 1)      # the most common label in each cell
    return Ps / cnt[:, None], Cs / cnt[:, None], votes.argmax(1).astype(np.uint8)

def remove_outliers(P, C, k=16, n_mad=4.0, L=None):
    """Drop isolated points: mean distance to the k nearest neighbours far above the typical value (robust median/MAD rule)."""
    d, _ = cKDTree(P).query(P, k=k + 1)
    m = d[:, 1:].mean(1); med = np.median(m); mad = 1.4826 * np.median(np.abs(m - med)) + 1e-12
    ok = m < med + n_mad * mad
    if L is None: return P[ok], C[ok]
    return P[ok], C[ok], L[ok]

# ---------------------------------------------------------------- orient the room: floor = z 0, walls along x/y
def camera_up(extrinsic):
    """'Up' in world coordinates, from the photos. People hold cameras level (no roll), so every camera's
    right-hand axis lies in the horizontal plane: up is the direction all those axes are perpendicular to.
    Falls back to the average camera 'down' axis when the photos all face the same way."""
    X = np.array([e[0, :3] for e in extrinsic]); Y = np.array([e[1, :3] for e in extrinsic])   # rows of R = camera axes in world
    w, v = np.linalg.eigh(X.T @ X / len(X))
    down = Y.mean(0)
    cand = v[:, 0]
    if w[1] < 0.05:                                   # right axes nearly parallel: cannot pin down a plane
        up = -down
    else:
        up = cand if cand @ (-down) > 0 else -cand    # sign: the cameras' 'down' axes point mostly down
    return up / np.linalg.norm(up)

def camera_centres(extrinsic):
    return np.array([-e[:, :3].T @ e[:, 3] for e in extrinsic])

def rot_to_z(up):
    up = up / np.linalg.norm(up); z = np.array([0, 0, 1.0]); v = np.cross(up, z); c = up @ z
    if np.linalg.norm(v) < 1e-9: return np.eye(3) if c > 0 else np.diag([1, -1, -1.0])
    vx = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + vx + vx @ vx * (1 / (1 + c))

def find_floor_level(h, bins=300):
    """Height of the floor: the lowest strong peak of the height histogram."""
    lo, hi = np.quantile(h, [0.005, 0.995]); hist, edges = np.histogram(h, bins=bins, range=(lo, hi))
    hist = np.convolve(hist, np.ones(3) / 3, mode="same"); thr = 0.35 * hist.max()
    for i in range(1, bins - 1):
        if hist[i] >= thr and hist[i] >= hist[i - 1] and hist[i] >= hist[i + 1]:
            return 0.5 * (edges[i] + edges[i + 1])
    return lo

def estimate_normals(P, k=20, sample=30000, seed=0):
    rng = np.random.default_rng(seed); idx = rng.choice(len(P), min(sample, len(P)), replace=False)
    tree = cKDTree(P); _, nb = tree.query(P[idx], k=k)
    X = P[nb] - P[nb].mean(1, keepdims=True)
    cov = np.einsum("nki,nkj->nij", X, X) / k
    w, v = np.linalg.eigh(cov)
    return P[idx], v[:, :, 0], w[:, 0] / (w.sum(1) + 1e-30)           # normal = smallest eigenvector, flatness

def wall_yaw(P):
    """Angle that turns the dominant walls onto the x/y axes (assumes a mostly rectangular room)."""
    _, n, flat = estimate_normals(P)
    vert = (np.abs(n[:, 2]) < 0.25) & (flat < 0.02)
    if vert.sum() < 50: return 0.0
    th = np.arctan2(n[vert, 1], n[vert, 0])
    return np.angle(np.exp(4j * th).mean()) / 4

def align_room(P, up, cam_centres=None):
    """Returns (P', 4x4 transform). Floor at z=0, z up, walls along x/y, min corner at the origin."""
    up = up / np.linalg.norm(up)
    h = P @ up; fl = find_floor_level(h)
    if cam_centres is not None and np.mean(cam_centres @ up) < fl:    # cameras must be above the floor
        up = -up; h = P @ up; fl = find_floor_level(h)
    R = rot_to_z(up); Q = (P @ R.T); Q[:, 2] -= fl
    yaw = wall_yaw(Q); c, s = np.cos(-yaw), np.sin(-yaw)
    Rz = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]]); Q = Q @ Rz.T
    mn = Q.min(0); mn[2] = 0; Q = Q - mn
    T = np.eye(4); T[:3, :3] = Rz @ R; T[:3, 3] = -(Rz @ R @ np.array([0, 0, 0.0]))  # (translation not needed outside)
    return Q, (Rz @ R, fl, mn)

# ---------------------------------------------------------------- optional: snap walls, floor and ceiling onto exact planes
def fit_plane(X):
    c = X.mean(0); n = np.linalg.svd(X - c, full_matrices=False)[2][2]
    return n, -n @ c

def detect_planes(P, tol, max_planes=10, min_frac=0.03, iters=700, sample=40000, seed=0):
    """Sequential RANSAC on a subsample: the biggest flat patches first. Returns [(unit normal, offset d)] with n.x + d = 0."""
    rng = np.random.default_rng(seed); Q = P[rng.choice(len(P), min(sample, len(P)), replace=False)]
    left = np.ones(len(Q), bool); planes = []
    for _ in range(max_planes):
        R = np.where(left)[0]
        if len(R) < min_frac * len(Q): break
        best = (0, None, None)
        for _ in range(iters):
            a, b, c = Q[rng.choice(R, 3, replace=False)]; n = np.cross(b - a, c - a); nn = np.linalg.norm(n)
            if nn < 1e-12: continue
            n = n / nn; k = int((np.abs(Q[R] @ n - n @ a) < tol).sum())
            if k > best[0]: best = (k, n, -n @ a)
        if best[0] < min_frac * len(Q): break
        n, d = best[1], best[2]
        for _ in range(3):
            inl = R[np.abs(Q[R] @ n + d) < tol]
            if len(inl) < 10: break
            n, d = fit_plane(Q[inl])
        planes.append((n, d)); left[R[np.abs(Q[R] @ n + d) < tol]] = False
    return planes

def square_up_planes(planes, P, tol, max_angle_deg=6.0):
    """Rooms are (mostly) rectangular: turn near-axis planes exactly onto the x/y/z axes and merge duplicates."""
    out = []
    for n, d in planes:
        ax = int(np.argmax(np.abs(n)))
        if np.degrees(np.arccos(min(1.0, abs(n[ax])))) < max_angle_deg:
            m = np.zeros(3); m[ax] = np.sign(n[ax]) or 1.0
            near = np.abs(P @ n + d) < tol; off = -np.median(P[near] @ m) if near.sum() else d
            n, d = m, off
        out.append((n, d))
    merged = []
    for n, d in out:
        for k, (n2, d2) in enumerate(merged):
            if abs(n @ n2) > 0.999 and abs(d - d2 * (1 if n @ n2 > 0 else -1)) < tol: break
        else: merged.append((n, d))
    return merged

def snap_to_planes(P, planes, tol, reach=2.0, passes=3):
    """Move every point within `reach * tol` of a plane onto it (corners: onto the line where two planes meet). Furniture is left alone."""
    P = P.copy(); N = np.array([n for n, _ in planes]); D = np.array([d for _, d in planes])
    for _ in range(passes):
        dist = P @ N.T + D; k = np.abs(dist).argmin(1); dk = dist[np.arange(len(P)), k]; m = np.abs(dk) < reach * tol
        P[m] -= dk[m, None] * N[k[m]]
    return P

def room_box(planes):
    """If the planes include a floor, ceiling and wall pairs along x and y: the room's inside dimensions."""
    dims = {}
    for ax, name in enumerate("xyz"):
        off = sorted(-d * n[ax] for n, d in planes if abs(n[ax]) > 0.999)
        if len(off) >= 2: dims[name] = off[-1] - off[0]
    return dims

def refine_with_planes(P, tol_frac=0.004, verbose=True):
    """Optional step after process(): returns the snapped cloud and a small report. `tol_frac` is the plane thickness as a share of the room's size."""
    size = np.linalg.norm(np.quantile(P, 0.99, 0) - np.quantile(P, 0.01, 0)); tol = tol_frac * size
    planes = square_up_planes(detect_planes(P, tol), P, tol)
    if not planes:
        if verbose: print("no planes found; cloud left as it is")
        return P, dict(planes=0, plane_list=[], room={})
    Q = snap_to_planes(P, planes, tol)
    moved = np.linalg.norm(Q - P, axis=1)
    info = dict(planes=len(planes), plane_list=planes, moved_fraction=float((moved > 0).mean()), median_move=float(np.median(moved[moved > 0])) if (moved > 0).any() else 0.0, room=room_box(planes))
    if verbose:
        print(f"{len(planes)} planes found; {info['moved_fraction']*100:.0f}% of the points snapped onto them (typical move {info['median_move']:.4f} units)")
        if info["room"]: print("room between the planes:", {k: round(v, 4) for k, v in info["room"].items()}, "(arbitrary units)")
    return Q, info

# ---------------------------------------------------------------- output
def write_ply(path, P, C, L=None):
    n = len(P); u8 = (np.clip(C, 0, 1) * 255).round().astype(np.uint8)
    fields = [("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("r", "u1"), ("g", "u1"), ("b", "u1")] + ([("label", "u1")] if L is not None else [])
    a = np.empty(n, dtype=np.dtype(fields)); a["x"], a["y"], a["z"] = P[:, 0], P[:, 1], P[:, 2]; a["r"], a["g"], a["b"] = u8[:, 0], u8[:, 1], u8[:, 2]
    if L is not None: a["label"] = L
    with open(path, "wb") as f:
        f.write((f"ply\nformat binary_little_endian 1.0\nelement vertex {n}\nproperty float x\nproperty float y\nproperty float z\n"
                 "property uchar red\nproperty uchar green\nproperty uchar blue\n" + ("property uchar label\n" if L is not None else "") + "end_header\n").encode()); a.tofile(f)

def read_ply(path, with_labels=False):
    with open(path, "rb") as f:
        hdr = b""
        while not hdr.endswith(b"end_header\n"): hdr += f.readline()
        text = hdr.decode(); n = int([l for l in text.splitlines() if l.startswith("element vertex")][0].split()[2]); has = "property uchar label" in text
        dt = np.dtype([("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("r", "u1"), ("g", "u1"), ("b", "u1")] + ([("label", "u1")] if has else []))
        a = np.fromfile(f, dtype=dt, count=n)
    P, C = np.stack([a["x"], a["y"], a["z"]], 1).astype(np.float64), np.stack([a["r"], a["g"], a["b"]], 1) / 255.0
    return (P, C, a["label"].copy() if has else None) if with_labels else (P, C)

def process(points, conf, colors, extrinsic, keep=0.7, voxel_frac=0.004, verbose=True, labels=None):
    """Full cleanup. Returns cloud (Nx3), colours, info dict. Size is still arbitrary."""
    if labels is None:
        P, C = points_to_cloud(points, conf, colors, keep); L = None
    else:
        P, C, L = points_to_cloud(points, conf, colors, keep, labels)
    box = np.quantile(P, 0.99, axis=0) - np.quantile(P, 0.01, axis=0); diag = np.linalg.norm(box)
    if L is None:
        P, C = voxel_downsample(P, C, voxel_frac * diag); P, C = remove_outliers(P, C)
    else:
        P, C, L = voxel_downsample(P, C, voxel_frac * diag, L); P, C, L = remove_outliers(P, C, L=L)
    up = camera_up(extrinsic); P, tr = align_room(P, up, camera_centres(extrinsic))
    ext = P.max(0) - P.min(0)
    info = dict(points=len(P), size=ext, labels=L, note="Size is arbitrary until you verify it with laser readings.")
    if verbose: print(f"{len(P):,} points, model size {ext[0]:.3f} x {ext[1]:.3f} x {ext[2]:.3f} (arbitrary units)")
    return P, C, info

# ---------------------------------------------------------------- compare with a measured (laser-scan) ground truth
def umeyama(A, B):
    """Similarity transform (s, R, t) minimising |s R A + t - B|."""
    ma, mb = A.mean(0), B.mean(0); a, b = A - ma, B - mb
    U, S, Vt = np.linalg.svd(b.T @ a / len(A)); D = np.eye(3)
    if np.linalg.det(U) * np.linalg.det(Vt) < 0: D[2, 2] = -1
    R = U @ D @ Vt; s = np.trace(np.diag(S) @ D) / (a ** 2).sum() * len(A)
    return s, R, mb - s * R @ ma

def similarity_icp(pred, gt, iters=60, trim=0.8, sample=20000, seed=0):
    rng = np.random.default_rng(seed); tree = cKDTree(gt)
    best = None
    ext_p, ext_g = np.ptp(pred, 0), np.ptp(gt, 0)
    for k in range(8):                                                    # 4 yaw turns x (upright, upside down): both clouds are axis-aligned
        c, s_ = np.cos((k % 4) * np.pi / 2), np.sin((k % 4) * np.pi / 2); Rz = np.array([[c, -s_, 0], [s_, c, 0], [0, 0, 1.0]])
        if k >= 4: Rz = Rz @ np.diag([1.0, -1.0, -1.0])
        A = pred @ Rz.T; sc = np.linalg.norm(ext_g) / np.linalg.norm(np.ptp(A, 0)); R = np.eye(3); t = gt.min(0) - sc * A.min(0)
        for _ in range(iters):
            idx = rng.choice(len(A), min(sample, len(A)), replace=False)
            X = sc * (A[idx] @ R.T) + t; d, j = tree.query(X)
            keep = d <= np.quantile(d, trim)
            s2, R2, t2 = umeyama(A[idx][keep], gt[j[keep]]); sc, R, t = s2, R2, t2
        X = sc * (A @ R.T) + t; d, _ = tree.query(X[rng.choice(len(A), min(sample, len(A)), replace=False)])
        err = np.median(d)
        if best is None or err < best[0]: best = (err, sc, R @ Rz, t)
    return best[1:]

def evaluate(pred, gt, thresholds=(0.01, 0.02, 0.05)):
    """Accuracy (prediction -> truth) and completeness (truth -> prediction), after the best similarity alignment.
    Units are those of `gt` (use metres). Returns a dict."""
    sc, R, t = similarity_icp(pred, gt)
    X = sc * (pred @ R.T) + t
    d_pg, _ = cKDTree(gt).query(X); d_gp, _ = cKDTree(X).query(gt)
    out = dict(scale_to_truth=sc, accuracy_median=float(np.median(d_pg)), accuracy_p95=float(np.quantile(d_pg, .95)),
               completeness_median=float(np.median(d_gp)))
    for th in thresholds:
        p, r = float((d_pg < th).mean()), float((d_gp < th).mean())
        out[f"precision@{th}"], out[f"recall@{th}"], out[f"f1@{th}"] = p, r, (2 * p * r / (p + r) if p + r else 0.0)
    return out


def _cube_rotations():
    """The 24 rotations that map the coordinate axes onto themselves (signed permutations with determinant +1)."""
    import itertools
    out = []
    for perm in itertools.permutations(range(3)):
        for sg in itertools.product([1, -1], repeat=3):
            M = np.zeros((3, 3))
            for i, (j, sgn) in enumerate(zip(perm, sg)): M[i, j] = sgn
            if np.linalg.det(M) > 0: out.append(M)
    return out

def _pca_frame(P):
    c = P.mean(0); w, v = np.linalg.eigh(np.cov((P - c).T)); v = v[:, ::-1]
    if np.linalg.det(v) < 0: v[:, 2] *= -1
    return c, v, np.sqrt(w.sum())

def similarity_icp_any(pred, gt, seed=0):
    """Find the size, rotation and shift that lay `pred` onto `gt` with NO assumption about either orientation or size.
    Coarse stage: 24 ways to match the principal axes x 5 starting sizes, each refined with a forgiving trimmed ICP
    (copes with a ground truth that covers only part of the room). Fine stage: the best 3 are polished."""
    rng = np.random.default_rng(seed); tree = cKDTree(gt)
    cp, Vp, rp_ = _pca_frame(pred); cg, Vg, rg = _pca_frame(gt)
    def refine(sc, R, t, idx, iters, trim):
        for _ in range(iters):
            X = sc * (pred[idx] @ R.T) + t; d, j = tree.query(X)
            keep = d <= np.quantile(d, trim)
            sc, R, t = umeyama(pred[idx][keep], gt[j[keep]])
        X = sc * (pred[idx] @ R.T) + t; d, _ = tree.query(X); k = max(1, int(trim * len(d)))
        return sc, R, t, np.sort(d)[:k].mean()
    idx_c = rng.choice(len(pred), min(3000, len(pred)), replace=False); idx_f = rng.choice(len(pred), min(8000, len(pred)), replace=False)
    runs = []
    for Rk in _cube_rotations():
        for f in (0.6, 0.8, 1.0, 1.25, 1.6):
            sc = f * rg / rp_; R = Vg @ Rk @ Vp.T; t = cg - sc * R @ cp
            runs.append(refine(sc, R, t, idx_c, 25, 0.5))
    runs.sort(key=lambda r: r[3]); best = None
    for sc, R, t, _ in runs[:3]:
        r = refine(sc, R, t, idx_f, 40, 0.7)
        if best is None or r[3] < best[3]: best = r
    return best[:3]

def evaluate_auto(pred, gt, thresholds=(0.01, 0.02, 0.05)):
    """Accuracy and completeness of `pred` against a measured cloud `gt` (metres), whatever the orientation of either."""
    sc, R, t = similarity_icp_any(pred, gt); X = sc * (pred @ R.T) + t
    d_pg, _ = cKDTree(gt).query(X); d_gp, _ = cKDTree(X).query(gt)
    out = dict(scale_to_truth=sc, accuracy_median=float(np.median(d_pg)), accuracy_p95=float(np.quantile(d_pg, .95)), completeness_median=float(np.median(d_gp)))
    for th in thresholds:
        p, r = float((d_pg < th).mean()), float((d_gp < th).mean())
        out[f"precision@{th}"], out[f"recall@{th}"], out[f"f1@{th}"] = p, r, (2 * p * r / (p + r) if p + r else 0.0)
    return out
