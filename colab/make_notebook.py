"""Builds room_from_photos.ipynb (Google Colab) from room_pipeline.py. Run: python make_notebook.py"""
import json, os
here = os.path.dirname(os.path.abspath(__file__))
pipeline = open(os.path.join(here, "room_pipeline.py")).read() + "\n\n" + open(os.path.join(here, "photo_groups.py")).read()

def md(t): return {"cell_type": "markdown", "metadata": {}, "source": t.strip("\n").splitlines(True)}
def code(t, form=False):
    c = {"cell_type": "code", "metadata": ({"cellView": "form"} if form else {}), "execution_count": None, "outputs": [], "source": t.strip("\n").splitlines(True)}
    return c

cells = []
cells.append(md("""
# Room photos → 3D point cloud (VGGT or VGGT-Omega, GPU)

Upload photos of a room, get back a cleaned **PLY point cloud** that you can import into the Cota app (Scan tab) and size with the **Verify** tab.

**Before you start:** *Runtime ▸ Change runtime type ▸ GPU* (T4 is enough; more memory = more photos at once).

**Photos:** 30–80 overlapping photos (60–80 % overlap), same lens, no zooming, good light. Order doesn't matter. Portrait photos are turned sideways automatically. Give the notebook a **.zip / .7z archive** (upload it to Google Drive and paste its path, or paste a direct download link: it is unpacked here in Colab), or a Drive folder, or upload files directly.

**What you get:** the shape of the room, floor at z = 0, walls along x/y. The **size is arbitrary** (a photo model has no real scale): fix it in the app's Verify tab with a few laser readings.

**Two photo models:** `VGGT` works straight away. `VGGT-Omega` (2026) scores better on rooms, but you have to ask for access first: open [facebook/VGGT-Omega](https://huggingface.co/facebook/VGGT-Omega), accept the terms, make a *read* token in your Hugging Face settings, and save it in Colab under the key icon on the left as `HF_TOKEN` (switch on notebook access). Choose `both` to run the two on the same photos and compare them.

**Licence:** VGGT-Omega and the 3D labels (Utonia) are for non-commercial use only. The original `facebook/VGGT-1B` weights are for non‑commercial use. For paid work use the commercial checkpoint (`facebook/VGGT-1B-Commercial`, needs approval on Hugging Face) or check the licence in the [VGGT repo](https://github.com/facebookresearch/vggt) first.

**Not yet run on real photos by the author of this notebook.** The cleanup, alignment and scoring code is tested on a synthetic room; the model calls follow the README of each model, so check them there if something errors.
"""))
cells.append(code("""
#@title 1 · Install (≈1–2 min)
import os, sys, subprocess
!nvidia-smi --query-gpu=name,memory.total --format=csv
if not os.path.exists('/content/vggt'):
    !git clone -q https://github.com/facebookresearch/vggt /content/vggt
if not os.path.exists('/content/vggt-omega'):
    !git clone -q https://github.com/facebookresearch/vggt-omega /content/vggt-omega
!pip install -q huggingface_hub safetensors einops opencv-python-headless pillow pillow-heif scipy matplotlib transformers
sys.path[:0] = ['/content/vggt', '/content/vggt-omega']
print('ready')
""", form=True))
cells.append(code("""
#@title 2 · Settings
PHOTO_SOURCE = "upload"  #@param ["upload", "archive", "drive_folder", "colab_folder"]
ARCHIVE = ""  #@param {type:"string"}
DRIVE_FOLDER = "/content/drive/MyDrive/room_photos"  #@param {type:"string"}
COLAB_FOLDER = "/content/photos"  #@param {type:"string"}
MODEL = "VGGT"  #@param ["VGGT", "VGGT-Omega", "both", "VGGT commercial"]
MAX_IMAGES = 0  #@param {type:"integer"}
CONFIDENCE_KEEP = 0.7  #@param {type:"slider", min:0.3, max:1.0, step:0.05}
VOXEL_FRACTION = 0.004  #@param {type:"number"}
GROUP_PHOTOS = "auto"  #@param ["auto", "always", "never"]
GROUPING_EFFORT = "normal"  #@param ["quick", "normal", "thorough"]
MAX_ROOMS = 3  #@param {type:"integer"}
LABELS_FROM = "photos"  #@param ["photos", "3D shape", "off"]
ROOM_HEIGHT = 2.4  #@param {type:"number"}
LABEL_MODEL = "openmmlab/upernet-convnext-small"  #@param ["openmmlab/upernet-convnext-small", "nvidia/segformer-b2-finetuned-ade-512-512"]
PLANE_FIT = "both"  #@param ["off", "on", "both"]
PLANE_TOLERANCE = 0.004  #@param {type:"number"}
# PHOTO_SOURCE (where your photos are):
#   upload        -> the easiest. Cell 4 then shows a "Choose files" button: pick your photos (or one .zip). Needs no Google Drive.
#   colab_folder  -> you already uploaded the photos with the folder icon on the left of Colab: put their folder in COLAB_FOLDER.
#   drive_folder  -> a folder of photos in your Google Drive (DRIVE_FOLDER). If the folder does not exist yet, cell 4 creates it and tells you to fill it.
#   archive       -> ARCHIVE is one or several (separated by commas) .zip / .7z / .tar.gz files or folders: a Google Drive path
#                    (e.g. /content/drive/MyDrive/kicker_dslr_undistorted.7z) or a direct download link (https://...).
#                    It is unpacked here in Colab, so you never have to unpack anything on your own computer.
# MAX_IMAGES 0 = choose from GPU memory. CONFIDENCE_KEEP = share of the most certain points to keep.
# GROUP_PHOTOS: finds which photos overlap (cheaply: it does not compare every pair), splits them into groups (e.g. separate rooms), and keeps the best photos of each group. One cloud per group (up to MAX_ROOMS). auto = only when you have more photos than the GPU can take at once (otherwise all your photos are used as they are); always = also for small sets; never = just take evenly spaced photos by file name. If the grouping finds no usable overlap it is ignored and the photos are used as they are. GROUPING_EFFORT: how many comparisons it may spend: quick 4 per photo, normal 8, thorough 20.
# MODEL: VGGT = the first one, no sign-in. VGGT-Omega = newer, needs access (see the top of this notebook). both = run the two on the same photos, one cloud each, so you can compare them with your laser in Cota.
# LABELS_FROM (optional): marks every point as wall, floor, ceiling, door, window or furniture/other. Cota uses it to pick door and window corners and to measure only between real walls.
#   photos   = a model looks at each photo.   3D shape = Utonia, a Point Transformer V3, looks at the finished cloud. If it can't run here, the photo labels are used.
# ROOM_HEIGHT: your room's height in metres, roughly. Only the 3D labels need it (a cloud from photos has no real size). It does not set the size of the cloud.
# LABEL_MODEL: openmmlab/upernet-convnext-small is listed as MIT-licensed; the NVIDIA SegFormer is for research/non-commercial use. Check the licence on Hugging Face before paid work.
# PLANE_FIT (optional) snaps walls, floor and ceiling onto exact flat planes (with labels, furniture is never touched): off = skip, on = only the snapped cloud, both = save both so you can compare them.
# PLANE_TOLERANCE = how thick a wall may look before it counts as one plane, as a fraction of the room's size.
# VOXEL_FRACTION = thinning, as a fraction of the room's size (0.004 = 4 mm in a 1 m room, 2 cm in a 5 m room).
""", form=True))
cells.append(code("#@title 3 · Pipeline code (tested locally on a synthetic room)\n" + pipeline, form=True))
cells.append(code("""
#@title 4 · Get the photos
import os, re, zipfile, shutil
def need_drive(path):
    if str(path).startswith('/content/drive') and not os.path.exists('/content/drive/MyDrive'):
        from google.colab import drive; drive.mount('/content/drive')
RAW = '/content/photos_raw'; shutil.rmtree(RAW, ignore_errors=True); os.makedirs(RAW)
if PHOTO_SOURCE == 'upload':
    from google.colab import files
    print('Choose your photos (several at once, or one .zip) in the box below...')
    for name, data in files.upload().items():
        p = os.path.join(RAW, name); open(p, 'wb').write(data)
        if name.lower().endswith('.zip'): zipfile.ZipFile(p).extractall(RAW)
    PHOTO_DIR = RAW
elif PHOTO_SOURCE == 'colab_folder':
    PHOTO_DIR = COLAB_FOLDER
elif PHOTO_SOURCE == 'drive_folder':
    need_drive(DRIVE_FOLDER)
    if not os.path.isdir(DRIVE_FOLDER):
        os.makedirs(DRIVE_FOLDER)
        raise SystemExit(f'The folder {DRIVE_FOLDER} did not exist, so it was just created in your Google Drive (My Drive > ' + os.path.basename(DRIVE_FOLDER.rstrip('/')) + '). Put your photos in it and run this cell again.')
    PHOTO_DIR = DRIVE_FOLDER
else:
    srcs = [a for a in re.split(r'[,\\s]+', ARCHIVE.strip()) if a]      # one link/path, or several separated by commas or new lines
    assert srcs, 'Fill in ARCHIVE in the settings cell, or set PHOTO_SOURCE to "upload".'
    for a in srcs: need_drive(a); fetch_and_extract(a, RAW)
    PHOTO_DIR = srcs[0] if len(srcs) == 1 and os.path.isdir(srcs[0]) else RAW
found = list_photos(PHOTO_DIR) if os.path.isdir(PHOTO_DIR) else []
if not found:
    here = sorted(os.listdir('/content'))[:12] if os.path.isdir('/content') else []
    raise SystemExit(f'No photos (.jpg .jpeg .png .heic) found in {PHOTO_DIR}. Things in /content right now: {here}. If you uploaded with the folder icon, set PHOTO_SOURCE to "colab_folder" and COLAB_FOLDER to that folder; otherwise set PHOTO_SOURCE to "upload" and run this cell again.')
print(f'{len(found)} photos found in {PHOTO_DIR}')
""", form=True))
cells.append(code("""
#@title 5 · Build the cloud(s)
import time, torch, numpy as np
assert torch.cuda.is_available(), 'No GPU: Runtime > Change runtime type > GPU'
T0 = time.time()
mem = torch.cuda.get_device_properties(0).total_memory / 1e9
paths = list_photos(PHOTO_DIR); assert paths, f'no photos found in {PHOTO_DIR}'
prepped = prep_photos(paths, '/content/photos_prepped')
models = ['VGGT', 'VGGT-Omega'] if MODEL == 'both' else [MODEL]
limit = MAX_IMAGES or min(max_images_for_gpu(mem, m) for m in models)      # the same photos for every model, or the comparison isn't fair
groups = None
if GROUP_PHOTOS == 'always' or (GROUP_PHOTOS == 'auto' and len(prepped) > limit):
    plan = plan_photos(prepped, budget=limit, effort={'quick': 4, 'normal': 8, 'thorough': 20}[GROUPING_EFFORT])
    usable = [g for g in plan['groups'] if len(g) >= 4][:MAX_ROOMS]
    biggest = max([len(g) for g in plan['groups']] + [0])
    if not usable or biggest < 0.4 * len(prepped):
        print('NOTE: the overlap search found little to link the photos together (plain walls? very different light?). Ignoring it: using the photos as they are.')
    else:
        groups = usable
        if plan['loners']: print(f"{len(plan['loners'])} photo(s) overlap with nothing and are left out")
if groups is None:
    groups = [pick_subset(prepped, limit)]
print(f'{len(paths)} photos found; building {len(groups)} cloud(s) from {[len(g) for g in groups]} photos (GPU {mem:.0f} GB, up to {limit} photos per cloud)')
CLOUDS = {}; LABELS = {}                      # file name -> (points, colours), and its labels
for gi, use in enumerate(groups):
    tag = '' if len(groups) == 1 else f'_room{gi + 1}'
    for model in models:
        mtag = '_' + MODELS[model]['short'] if len(models) > 1 else ''
        print(f'--- {model}{tag}')
        try: out = run_model(use, model)
        except Exception as e:
            free_gpu()
            if model != 'VGGT-Omega': raise
            print(f'VGGT-Omega did not run: {type(e).__name__}: {str(e)[:300]}')
            print('If this is about access: see "Two photo models" at the top of this notebook.')
            if len(models) == 1: raise SystemExit('Fix the above, or set MODEL to "VGGT".')
            continue
        free_gpu()
        lab_maps = segment_labels(out['colors'], LABEL_MODEL) if LABELS_FROM != 'off' else None
        free_gpu()
        P, C, info = process(out['points'], out['conf'], out['colors'], out['extrinsic'], keep=CONFIDENCE_KEEP, voxel_frac=VOXEL_FRACTION, labels=lab_maps)
        L = info['labels']; del out, lab_maps
        if LABELS_FROM == '3D shape':
            try: L = labels_3d(P, C, info['cams'], ROOM_HEIGHT, photo=L); print('labels made from the 3D shape (Utonia)')
            except Exception as e: free_gpu(); print(f'NOTE: the 3D labels did not run ({type(e).__name__}: {str(e)[:200]}). Using the labels from the photos.')
        if L is not None: print('labelled points:', {CLASS_NAMES[k]: int((L == k).sum()) for k in CLASS_NAMES if (L == k).any()})
        if PLANE_FIT != 'on': n = f'room_cloud{mtag}{tag}.ply'; CLOUDS[n] = (P, C); LABELS[n] = L
        if PLANE_FIT in ('on', 'both'):
            P_pl, plane_info = refine_with_planes(P, PLANE_TOLERANCE, labels=L)
            n = f'room_cloud_planes{mtag}{tag}.ply'; CLOUDS[n] = (P_pl, C); LABELS[n] = L
for name, (Pc, Cc) in CLOUDS.items(): write_ply('/content/' + name, Pc, Cc, LABELS.get(name))
P, C = list(CLOUDS.values())[-1]              # the one scored by default: the last one made
print(f'done in {time.time()-T0:.0f} s  ->  ' + ', '.join('/content/' + n for n in CLOUDS))
""", form=True))
cells.append(code("""
#@title 6 · Look at it
import matplotlib.pyplot as plt
fig, ax = plt.subplots(len(CLOUDS), 2, figsize=(12, 5 * len(CLOUDS)), squeeze=False)
for r, (name, (Pc, Cc)) in enumerate(CLOUDS.items()):
    i = np.random.default_rng(0).choice(len(Pc), min(60000, len(Pc)), replace=False)
    ax[r, 0].scatter(Pc[i, 0], Pc[i, 1], c=Cc[i], s=0.4); ax[r, 0].set_title(name + ': from above (floor plan)'); ax[r, 0].set_aspect('equal')
    ax[r, 1].scatter(Pc[i, 0], Pc[i, 2], c=Cc[i], s=0.4); ax[r, 1].set_title(name + ': from the front'); ax[r, 1].set_aspect('equal')
plt.show()
""", form=True))
cells.append(code("""
#@title 7 · Download the cloud(s)
from google.colab import files
for name in CLOUDS: files.download('/content/' + name)
""", form=True))
cells.append(md("""
## Then, in the Cota app
1. **Import scan / CAD** → choose `room_cloud.ply`.
2. Open **Verify**. Measure each suggested A → B pair with your laser and type the readings in. About 6 readings give a size you can trust, with an error estimate.
3. Comparing two models? Do this for each cloud, with the **same** laser readings. The one with the smaller error fits your room better.

---
## Optional: score it against a measured room (ground truth)
Datasets that pair ordinary photos with a laser‑scanned 3D model of a room (the laser scan is the "correct" answer):
* **ETH3D** (high‑resolution DSLR photos of indoor and outdoor scenes with laser‑scan ground truth): https://www.eth3d.net/datasets
* **ScanNet++** (indoor rooms: DSLR photos and a sub‑millimetre laser scan; needs a signed data agreement): https://scannetpp.mlsg.cit.tum.de/scannetpp/

For ETH3D, copy the link of `<scene>_dslr_undistorted.7z` (right-click ▸ copy link address) into `ARCHIVE`, run steps 1–7, then put the link or Drive path of `<scene>_scan_clean.7z` into `GT_ARCHIVE` in step 8. Nothing needs unpacking on your own computer. The scan should cover the whole room.
"""))
cells.append(code("""
#@title 8 · (optional) Compare with a laser-scan ground truth  (about 1 minute)
GT_ARCHIVE = ""  #@param {type:"string"}
# GT_ARCHIVE: Drive path(s) or download link(s) of the scan archive (e.g. kicker_scan_clean.7z); several can be separated by commas. Leave empty to upload .ply files instead.
!pip install -q open3d
import open3d as o3d
GT = '/content/gt'; shutil.rmtree(GT, ignore_errors=True); os.makedirs(GT)
if GT_ARCHIVE.strip():
    for a in [a for a in re.split(r'[,\\s]+', GT_ARCHIVE.strip()) if a]: need_drive(a); fetch_and_extract(a, GT)
else:
    from google.colab import files
    for n, d in files.upload().items(): open(os.path.join(GT, n), 'wb').write(d)
plys = find_files(GT, ['.ply']); assert plys, 'no .ply file found in the scan archive'
print(len(plys), 'scan file(s):', [os.path.basename(p) for p in plys][:6])
gt = np.vstack([np.asarray(o3d.io.read_point_cloud(p).points) for p in plys]); print(f'{len(gt):,} scan points')
if len(gt) > 400000: gt = gt[np.random.default_rng(0).choice(len(gt), 400000, replace=False)]
for name, (Pc, Cc) in CLOUDS.items():
    res = evaluate_auto(Pc, gt)               # works out the scan's orientation and size by itself
    print(f"== {name}")
    print(f"size correction the photo model needs to match the scan: x {res['scale_to_truth']:.4f}")
    print(f"median error {res['accuracy_median']*1000:.1f} mm   95% of points within {res['accuracy_p95']*1000:.1f} mm   (after the best size/rotation fit)")
    print(f"how well the scan is covered: median gap {res['completeness_median']*1000:.1f} mm")
    for t in (0.01, 0.02, 0.05): print(f"within {int(t*100)} cm: precision {res[f'precision@{t}']:.2f}  recall {res[f'recall@{t}']:.2f}  F1 {res[f'f1@{t}']:.2f}")
print('NOTE: this needs a scan that covers the whole room you photographed. If the scan covers only part of it, the fit can be wrong (check that the size correction looks sensible).')
""", form=True))

nb = {"cells": cells, "metadata": {"accelerator": "GPU", "colab": {"provenance": [], "gpuType": "T4"},
      "kernelspec": {"display_name": "Python 3", "name": "python3"}, "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}
json.dump(nb, open(os.path.join(here, "room_from_photos.ipynb"), "w"), indent=1)
print("wrote room_from_photos.ipynb with", len(cells), "cells")
