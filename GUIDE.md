<img src="brand/cota.svg" width="96" alt="Cota icon">

# Cota guide

*Cota: a measured height point on a plan (Spanish, Portuguese). Type in a few measurements, get a labelled 3D model and a printout someone can build from.*

Type in measured points, get a labelled 3D model and a printable sheet.

## Getting started
Open the app and you land on a **Start a project** screen with four ways in: **Enter measurements** (type points from a tape or laser), **Use tape distances** (only lengths between points), **Import a scan or CAD file**, or **Open a saved project**. There is also a link to an example and one to the phone page. **Projects ▸ + New** always gives you a blank project, and **?** explains the steps (get points in, shape and check, share). Empty tabs say what to do next.

## Run
**Mac app.** See the [front page](README.md) for the download. It needs no server and no internet. Double-click a `.cota` file to open it, ⌘S saves to a file, and the menus have the usual commands. Projects are kept in `~/Library/Application Support/Cota`.

**In the browser.** Everything stays in your browser: nothing you type or import is sent anywhere. Work is saved as you go. Clearing the browser's site data also clears your projects, so use **Save to file** for anything you want to keep.

**Moving projects between the browser and the app.** Each keeps its own projects. In the browser, open **Projects ▸ Save all projects to one file**. In the app, choose **Bring projects from the browser** and pick that file. Earlier versions, scans and the laser calibration come along, and the browser keeps its copy. The same file is a full backup.

**Running it from the source code.** Browsers block ES modules from `file://`, so serve the folder and open http://localhost:8766:

```bash
python3 -m http.server 8766 --bind 127.0.0.1
```

**Building the Mac app.** On a Mac with Apple silicon:

```bash
bash desktop/build.sh
```
The script puts these files into Electron: a fixed version, downloaded once from its official releases and checked against its published checksum. The result is `dist/Cota.app`. Run it again after changing any file. `bash desktop/release.sh` also makes the `.dmg` for a release.

## Use
1. Pick units, enter x (right), y (forward), z (up) from one origin. Or **Paste x,y,z rows…**.
2. **Surface** menu: convex hull, concave (alpha shape) or none. In alpha mode, drag the slider down from 100% until the dents appear; lower still and holes open, so stop before that. Alpha mode works up to 70 points and only judges how far apart nearby points are, so it can't see a notch that is as small as the gaps inside the shape. Check it against what you know is real.
2b. **Distances**: instead of x,y,z, add tape-measure lengths between pairs of points (or paste lines like `A B 2400`) and press **Solve positions**. The first point becomes the origin, the second goes on the X axis, and the third goes on the floor. You need about 3×points−6 lengths. The app warns when you have too few or when measurements disagree, and the list shows solved − measured for each length (red = re-measure). **Mirror** flips left/right.
2c. For exact control, set Surface to None, tick points (in the table or by clicking them in 3D) and press **Edge** or **Face**.
3. **Printout / PDF…** gives a sheet with views, coordinates, edge lengths and slopes, and your notes. Use the browser's Save as PDF.
4. **Import** (point clouds and CAD) and **Export** are described below.
5. **Projects** opens earlier work; **Save to file** makes a backup.

## Photos → 3D cloud on a GPU (`colab/room_from_photos.ipynb`)
Open the notebook in Google Colab (upload it, Runtime ▸ Change runtime type ▸ GPU), run the cells in order: install, settings, photos, build the cloud, preview, download `room_cloud.ply`. For the photos, the easiest is `PHOTO_SOURCE = upload` (the default): cell 4 shows a Choose files button, no Google Drive needed. Other choices: `colab_folder` (photos you uploaded with Colab's folder icon), `drive_folder` (a folder in your Google Drive; cell 4 creates it if it doesn't exist, then you fill it and re-run), or `archive` (a Drive path or download link to a `.zip` / `.7z`, unpacked in Colab). It uses a photo model (a network that works out camera positions and depth for all photos in one pass), then cleans the result: keeps the confident points, thins them, removes strays, makes the floor z = 0 and squares up the walls. **The size is arbitrary**: import the PLY and use the Verify tab.
- **Which photo model** (`MODEL`): `VGGT` works straight away. `VGGT-Omega` is newer and scores better on rooms in a 2026 comparison, but you must ask for access on [Hugging Face](https://huggingface.co/facebook/VGGT-Omega) and save your token in Colab as `HF_TOKEN`. `both` runs the two on the same photos and saves one cloud each (`room_cloud_vggt.ply`, `room_cloud_omega.ply`): check both in the Verify tab with the same laser readings and keep the better one.
- Photos can be in any order. 30–80 overlapping photos; the notebook limits how many it feeds the model from the GPU's memory (VGGT: about 40 on a 16 GB T4, reported by one source; VGGT-Omega: more, worked out from its published memory table).
- **Licence:** the original VGGT, VGGT-Omega and Utonia weights are non-commercial; VGGT has a commercial checkpoint (needs approval). Check before using it for paid work.
- **Optional plane fitting** (`PLANE_FIT` in the settings cell: off / on / both). Rooms are mostly flat walls, floor and ceiling. The notebook finds the big flat patches, squares them onto the axes, and snaps the points that lie on them onto exact planes. With labels on, only points marked wall, floor or ceiling are used and moved, so furniture is left alone. It also reports the room's dimensions between the planes. With `both` it saves `room_cloud.ply` and `room_cloud_planes.ply` and the scoring cell scores both, so you can see whether it helps. Plane fitting assumes a mostly rectangular room and also flattens any real bulge in a wall.
- **Photo grouping** (`GROUP_PHOTOS`: `auto` by default, so it only runs when you have more photos than the GPU can take at once; `always` / `never` also exist, and if it finds no usable overlap it is ignored and your photos are used as they are). It boosts the contrast of each photo before looking for keypoints, because plain painted walls otherwise give almost none: before the model runs, the notebook works out which photos overlap *without comparing every pair*. A photo probes batches of 10 candidates until one matches (the first match makes a small segment). Segments then merge through their "edge": the pair of photos, one from each segment, that look most alike (tiny thumbnails decide which to try first). The first matching pair merges two segments, and this repeats until nothing merges. Each resulting group (for example one per room) is cut down to the GPU's photo budget by taking evenly spaced photos along its overlap chain, then gets its own cloud (`room_cloud_room1.ply`, `_room2`, …, up to `MAX_ROOMS`). Photos that match nothing are reported and left out. `GROUPING_EFFORT` sets the most comparisons allowed (4, 8 or 20 per photo). Tested with a stand-in matcher (a 300-photo walk grouped with 0.7% of all pairs; a 150-photo walk plus an 80-photo loop plus 3 strays: exact, 4%) and with real SIFT feature matching on synthetic photos (68 photos, 2 rooms plus 2 strays: exact, 19% of all pairs). It has not been tried on real room photos. Plain walls with few features, or photos taken in very different light, can make real overlaps go unnoticed; the result then splits a room into pieces, it does not mix rooms.
- **Labels** (`LABELS_FROM`: `photos` by default, `3D shape` or `off`). With `photos`, a second, ready-made model (UperNet-ConvNeXt trained on the ADE20K indoor/outdoor scene dataset) labels every pixel of every photo, and the notebook carries each label onto the 3D points: wall, floor, ceiling, door, window, furniture/other. The labels are saved inside the PLY (a `label` property) and Cota reads them. Licence: `openmmlab/upernet-convnext-small` is listed as MIT; the NVIDIA SegFormer alternative is research/non-commercial. Check the licence on Hugging Face before paid work. With `3D shape`, Utonia (a Point Transformer V3) labels the finished cloud instead. It was taught in metres, so give a rough `ROOM_HEIGHT`; it does not know ceilings, so those come from the room's shape and the photo labels. If it can't be installed in your Colab, the photo labels are used and a note says so. Labelling is not tested on real photos or in Colab; the label handling around it (carrying labels through thinning, clean-up and alignment, saving and reading) is tested on a synthetic room.
- An optional last cell scores the cloud against a laser-scanned ground truth: median error, coverage, and the scale correction needed.
- Tested locally (no GPU): photo preparation, geometry conventions (a ray-cast synthetic room), cleanup, floor and wall alignment, PLY writing and reading, and the scoring code, with `python colab/test_pipeline.py`. **Not tested:** the calls to VGGT, VGGT-Omega and Utonia, and the Colab install steps. Treat the first run as a test.
- Regenerate the notebook from `colab/room_pipeline.py` with `python colab/make_notebook.py`.

## Mapping a surface from reference points (Trilateration tab)

Stand at a reference point (a **station**), aim the laser at spots on the surface and type each distance. Use two stations or more (A, B, C, D…). Spots appear on the map and in the 3D view as soon as two stations have measured them; spots with one distance show as a dashed circle.

- **Which station is which:** pick the station you stand at with the coloured chips. Every distance is stored as "from station X". The table has one column per station, colour-coded the same way, and the selected spot's distances are listed as "measured from X". The helper line shows which spots you still have not measured from where you stand.
- **Measurement sheet.** Each spot has a row and each station has a coloured column. Choose **↓ walk from the top** to work down the list, or **↑ walk from the bottom** to work back up. Changing direction or clicking a station or column heading focuses the first empty cell in that direction by default. Enable **Re-measure every row** to walk through existing readings, including filled cells. The next target is shown beside Measure. A gold outline indicates a replacement. Selecting a different surface ends this mode. Type a distance and press **Enter** (Next on a phone), or take a laser reading, to move to the next empty cell. Enter on an empty cell skips a spot. At either end, the cursor moves to the blank bottom row where you can add a new spot. Reselect the station to revisit skipped spots.
- **Bosch laser over Bluetooth (GLM / PLR):** press "Connect laser" (Chrome or Edge, desktop or Android; not iPhone/Safari). The big **Measure** button (always at the bottom of the tab) takes the reading and types it into the cell under your cursor, exactly like typing it and pressing Enter, so the cursor moves on. After a reading taken with this button the dot is switched on again for the next target. "Measure from the" front edge / rear edge / tripod thread / pin is sent to the device with each measurement, and "Extra offset (mm)" is added on top (for a plate, a pole end, etc.). **Hands-free:** press the measure button on the laser itself; its answer (for example `0004a074000086` = bytes 00 04, then a074 0000 read as a little-endian number 0x000074a0 = 29856 steps of 0.05 mm = 1492.8 mm) is converted to your unit, put into the next empty cell of the current station's column and the cursor moves on, so nothing on the computer needs touching. A filled cell is replaced only when targeted directly or when re-measurement is enabled. The app remembers the target across focus changes. New laser readings also retain the received distance, reference edge, offset and packet in the project. For presses on the device, Cota follows the edge set on the laser. With an extra offset or a calibration, the edge must match your setting (otherwise the reading is ignored with a message, because the offset belongs to one edge). **Messages from the laser** in the laser card lists everything sent and received. Protocol: Bosch's published MT connectivity protocol, as used in PointerEvent/bosch-plr-demo. Tested with a PLR 50 C.
- **Distance and tilt together (GLM / PLR with a tilt sensor).** On the laser choose **indirect length** (the triangle with a solid line along the bottom) and press its own button. Cota stores the horizontal **length** as standard (the big number on the laser), or the **beam length** if you choose it under *With tilt, store* above **Measure**. Both lead to the same position: a length is used as it is, a beam length is reduced by the height difference. The sheet shows *length* or *beam* under such readings, and the selected-spot panel can switch a single reading. The original values from the laser are always kept. Cota also works out the spot's height: station height + beam × sin(tilt). The height shows in grey under Z; a height you type wins. With tilt from several stations, near readings count more, and a disagreement over 30 mm is flagged (check the laser height of each station). At a steep angle the tilt sensor (±0.2°) gives about 5 mm of height error at 2 m. The computer cannot start this kind of reading on a PLR 50 C, so the on-screen **Measure** button gives distance only. Messages that are not distances (area, volume, angle and so on) are refused.
- **Calibrate on the tripod.** Press **Calibrate on the tripod…** in the laser card to find the extra offset that makes readings start at the tripod's turning centre. The only thing needed is two facing, parallel walls, such as a hallway: measure the width with the laser's rear edge held against one wall, then both walls from the tripod with half a turn in between. Offset = (width − first − second) / 2. A second round with the tripod moved a little catches mistakes. Expect about ±1 to 1.5 mm if single readings are good to 1.5 mm. **Extra** has a second method with marks along one long straight wall, for a cross-check. The offset is only valid for the edge it was measured from and as long as the laser sits the same way on the tripod. Not yet tried with a real laser.
- **Turning angle.** With a degree scale on the tripod, type the angle above **Measure**: 0° is aimed at B (or at A from any other station), clockwise is positive. It is stored with every laser reading until you change it or move to another station, and it places a spot from one station. The position is then only as good as the scale (Cota assumes 1°, about 35 mm at 2 m). As soon as a second distance exists, the distances decide the position and the angle only settles which side the spot is on. Tilt and turning angle can also be typed or corrected in the selected-spot panel.
- **If the laser stops advancing.** Check the message beside **Measure**. A failed send or timeout leaves the cell ready for another attempt. If the laser still doesn't reply, click **Disconnect**, then **Reconnect laser**. Select the station again to resume at its first empty cell. You can also type the distance and press **Enter**.
- **Several surfaces:** "+ New surface" starts a separate surface object (own stations, spots and 3D group); pick between them with the selector.
- **A is the origin, B lies along X.** Enter the A–B distance in the project unit. Extra stations are placed from their distances to any two stations that are placed already. **Mirror all** turns the whole layout over.
- **Each spot keeps its own place.** Two distances fit two places. A new spot takes the one nearest its neighbour in the sheet, so a walk along a wall or a row stays together. If one is in the wrong place, click it on the map and then click its **hollow dot**, or press **⇄** in the sheet. Only that spot moves, whatever the stations, heights or other spots do. To move many, press **Select several** (or hold Shift), drag a box around them and choose **Move to their other places**. Your choice wins over a turning angle or a third reading. If those disagree, the spot's panel says so and offers **Let the readings decide**.
- **Z is optional and can come later.** Without Z or a tilt reading a spot is placed as if level with the laser; type Z in the table or in the selected-spot panel and it moves to the right place.
- **Interactive:** click a spot on the map, in the table or in the 3D view to rename it, set Z, edit or delete any distance, or add a distance measured from any other spot or station. The panel suggests which station to measure from next.
- **Checks.** On raw surfaces, ± estimates position uncertainty from the assumed reading noise and the geometry of the rays. A full instrument and station error budget would also need setup uncertainty. Orange rings indicate weak geometry. Δ is the signed distance from the fitted model minus the actual reading. Red flags a difference exceeding both five times the assumed reading noise and 0.3% of the reading. Use it as a prompt to check the setup and remeasure.
- The surface and station groups use the name of the survey. Focus any row field, including Z or the point label, to locate the spot in the 3D view. Enter in a Z cell advances along the height column. A point with no solved position shows a waiting message.

### A third station

For an existing two-station job select **Continue measuring on a copy**. This locks the original readings and gives the copy independent point IDs. Choose **+ Station**, open the setup for C, enter its distances to at least two other stations and the laser height at C, and press **Set station**. If it lands on the wrong side, click it on the map and then its hollow dot. Choose a C position well away from the A–B line. Stations need not see each other all round: D can be tied to B and C alone. Leave the distances you can't measure empty; Cota shows the worked-out distance there in grey. A third link, such as C–D, is a good check. Only A–B is always needed, so let A and B be two stations that see each other. Measure the same physical mark for each row and use the same height datum.

For fixed or assumed heights, two distances can give mirror locations. A third, well-positioned station can distinguish them and supplies a consistency check. Cota fixes A and B in the local coordinate frame and estimates other positions jointly using the horizontal distances implied by the measured ranges and heights. It uses least squares, so the fitted position can miss all three circles. Each original measurement remains in the sheet. Check the signed differences under all three ranges. A single inconsistent reading can shift several residuals. Recheck the target and instrument reference, and check the links and height of C if many points disagree. Independent check distances are useful even when the fit looks good.

### Calibrating a surface

1. In **Trilateration**, choose a measured surface and click **+ Calibrated copy**. The app locks the source readings and makes an independent copy of the rows, distances, heights and side choices. A further copy inherits the existing controls. The 3D view, geometry exports and printout use the chosen version of each survey. Saving a project keeps all versions.
2. Enter **Measured distance** between two points or use **Load distances…**. Plain text accepts one pair and length per line, such as `13,1,5030`, in project units. The supplied reference CSV reads only non-empty **Notebook (m)** cells and converts metres into project units. Adding the same pair again updates that control.
3. **Known coordinates** fixes X and Y together, Z alone or all three. You can also edit the Z column on the copy. **New XYZ point** adds an independent point to the fitted surface. Fixed coordinates use the A–B frame. Click a control to edit it or × to remove it.
4. Each solve starts from the measured network. Calibration holds station positions fixed and adjusts XY by weighted least squares. The initial setting treats manual lengths as having one tenth the uncertainty of station shots, giving each 100 times the weight. Change this assumption in **Fit settings & file format**. The plan area is the sum of the projected height-map triangles at the selected tightness.
5. Compare the raw and fitted errors and check how far points moved. Fit errors measure agreement with the controls used. Keep independent lengths out of the fit to test accuracy. Survey coordinates are read-only in Points. Use **Lock readings** to freeze capture without creating a copy or explicitly unlock a raw survey to resume editing.

Tested on simulations only (2 mm noise, 4 stations): about 2 mm median position error with two stations, 1.5 mm with three, and an injected 40 mm error is flagged. Not yet tried with a real laser.

## Combining scans and measurements

- Drop one or more files on the view, or use **+ Add scan / CAD**. Every scan has separate units, axis, visibility, opacity, colour and Verify readings. Select a layer in **Scan** to edit it. Check the source units and up axis first.
- To place a scan on measured points, under **Line up this scan** choose *Measured points*, pick a visible project point, click **Pick on scan**, and click the matching vertex. Use at least two well-separated pairs and press **Align**. By default this estimates horizontal rotation and XYZ translation. Enable **Allow tilt** with at least three non-collinear matches for 3D rotation. **Allow resize** also estimates uniform scale and is disabled for a laser-scaled layer.
- Check the mismatch of each pair and the root mean square (RMS) across the matches. **Manual placement** takes XYZ in project units, angles in degrees and a scale multiplier. **Reset placement** restores the unaligned pose and keeps matches for reuse. Moving a scan leaves surveyed and previously picked project points unchanged.
- The separate **Export visible layers + points (.xyz)** button combines visible scan vertices and project points in project units, Z up. This uses all vertices even when the viewport displays a subset. Project files keep layer settings, pose, matches and the scans themselves. Use **Relink** only for older `.json` projects or after clearing storage.

## Scale & verify a photo model (Verify tab)
For models built from photos (Polycam, RealityScan, Meshroom, COLMAP… exported as PLY, OBJ, LAS or glTF). Such a model has the right shape but an unknown size, and may be slightly stretched.
1. Import the model (Scan tab), then open **Verify**.
2. The app suggests a pair of points (orange A and B). Measure it with your laser and type the reading. **Can't reach it?** Press "suggest another", or "Pick my own pair" and click two points on the scan.
3. **Suggestions respect walls.** Cota finds the big flat surfaces in the model (walls, floor, ceiling) and never suggests a line that crosses one or runs into something solid. It prefers readings **between two facing surfaces** (a wall and the opposite wall, floor and ceiling): aim the laser straight at the other surface, no exact spot needed. The two surfaces are outlined in orange in the view. If you pick your own pair and the line looks blocked, it warns you. In simulated two-room apartments (8 + 6 random models) 1 of 85 suggestions still crossed the dividing wall, before the fix about half did. Surface finding is tuned on synthetic rooms only; very noisy models may need more care.
3a. **With labels** (a PLY from the notebook): the model can be coloured by label (Colour ▸ Label). Only real walls, floor and ceiling count as surfaces to measure between (not tabletops or cupboards). Doors and windows are found as openings with four corners each, and their width and height are suggested as readings, especially as independent checks once the model is accurate enough. In 8 simulated labelled apartments, 11 of 80 suggestions were door or window sizes and none crossed a wall (4 touched the door frame itself, where "through the wall" is ambiguous).
3b. **How the next pair is chosen:** the app keeps a statistical estimate of the model's size and of any stretch in each direction. For each candidate pair it works out how much one more reading would shrink the uncertainty, and suggests the one that helps most. It says what it expects ("should cut the worst case from ±1.05% to about ±0.73%").
4. **What you see:** a meter (certainty versus your target), the overall size ± its uncertainty, the stretch along the model's longest, middle and shortest direction ± a 95% range, the worst-case and typical uncertainty of *any* distance in the model, the longest dimension in your unit, and a small chart of the worst-case uncertainty after each reading.
5. **It's done** when the worst-case 95% uncertainty is at or below your target (default ±0.5%). The model is then rescaled and, if the readings show it, corrected for stretch along each direction.
6. A reading that doesn't fit is flagged, left out of the fit, and the reason is shown. Readings that disagree overall, more than reading noise explains, are reported as a possibly bent or warped model.
7. **Settings:** target accuracy, reading noise (default 3 mm: laser accuracy plus how well you aim at the same spot in the model) and expected distortion (default 1%). Set the reading noise honestly. The error bars are only as good as that number.
8. Do this before picking measuring points from the scan, because it changes the model's size.

Tested on simulated rooms. With the reading noise set correctly, the 95% ranges contained 96% of 383 held-out distances (16 trials). With the noise set too low (3 mm when 4.5 mm was real) they contained only 90%. A model stretched 4% in height was detected, corrected and passed. A reading 150 mm off was flagged. Typically 6 readings are needed, because shear and stretch in all directions have to be ruled out. Not yet tried on a real photo model.

## Field entry on a phone (`field.html`)
For quick surveys with a laser and a measuring stick: Z (height) is exact, X and Y are rough (cm).
- **Height first.** The Z box is at the top, big, with a number keypad. Type the reading and press **Add point** (or the keyboard's Done/Enter). Undo removes the last point and steps the position back.
- **Laser line mode:** choose **Ref − reading**, enter the laser line's height once, then type only the stick reading each time (Z = reference − reading). **Ref + reading** is for readings above the line.
- **Grid walk:** set the X/Y start and the step (for example 50 cm). After each point X moves on by one step. **Next row** goes to the next Y. **Snake rows** makes the next row run the opposite way, so you can walk back and forth. **Free** mode lets you type X and Y each time, or tap the map to put the cursor there.
- **Units:** enter X/Y in cm (or mm/m) and Z in mm (or cm/m); the project stores whatever unit you choose in ☰ Settings.
- **Map tab:** the surface as seen from above, coloured by height (blue-green-yellow), with the Z values, the lowest/highest/range and the cursor. **List tab:** edit or delete any point.
- **Share:** ☰ → Share/save CSV (the phone's share sheet), copy CSV, or save the project `.json`, which opens in the full app (Projects ▸ Open file). It also saves in the phone's browser, so a reload doesn't lose points.
- **In the full app:** the points arrive in a group whose surface is **Height map**: a triangulated terrain coloured by height. The **Height ×** menu stretches heights, so a 12 cm slope over 4 m is visible.

**Getting the page onto the phone**
1. Same Wi-Fi (at home, to try it): run `python3 -m http.server 8766 --bind 0.0.0.0` in this folder, find the Mac's address with `ipconfig getifaddr en0`, and open `http://THAT-ADDRESS:8766/field.html` on the phone. This needs the Wi-Fi, so it won't work in the field.
2. For use with no signal: open https://emrailklmin.github.io/cota/app/field.html on the phone once, then Share ▸ Add to Home Screen. It then runs offline (it caches itself the first time), and the points stay in the phone until you share them. `field.html` has no dependencies, but opening it straight from the phone's Files app is unreliable, especially on iPhone.

## Groups
Use groups to keep separate objects apart, such as a shed and a fence post, or a roof and a wall.
- **Points tab → Groups:** each group has a colour, a name, a show/hide eye and a point count. The filled dot marks the group that new points (typed, pasted, picked from a scan, or sampled) go into. **×** asks first, then removes the group: with its points, or keeping them in another group. Groups made by Trilateration are listed once they have points, and are removed together with their survey.
- Move points between groups with the **Group** column, or tick points and use **Move to…** in the bar at the bottom.
- **Surface tab:** hull, alpha or none, set per group. Each group is wrapped on its own, so two objects aren't merged into one blob.
- Edges and faces belong to the group of their first point. They are drawn in the group's colour.
- **Printout:** an overview page, then one page per object (views, points, edge lengths). **Exports:** DXF layers named like `SHED_EDGES`, OBJ objects, and a group column in the CSV. Old project files open as a single group.

## Points and labels
**Show ▾** (top of the 3D view): hide the measured points, their labels or the edge lines to look at the surface alone, and set the point size in pixels. Points keep the same size on screen when you zoom.

## Keyboard

⌘Z and ⇧⌘Z (Ctrl+Z and Ctrl+Y) undo and redo every change in the open project, up to 100 steps, until you reload or open another project. Backspace or Delete removes everything selected, as one step. Locked scans and objects stay, and points from Trilateration can only be removed there. ⌘C, ⌘V and ⌘D copy, paste and duplicate the selected objects. ⌘A selects all points, or all objects in the Objects tab. The arrow keys move the selection 1 cm (Shift 10 cm, Alt 1 mm), Page Up and Page Down lift and lower it. **B** selects with a box, **F** zooms to the selection, Esc clears it, ⌘S saves to a file.

## Moving around the 3D view

Drag to rotate, right-drag to pan, scroll or pinch to zoom toward the mouse. Click an arrow in the bottom right corner to look along it. **View** holds what is drawn: points, labels, edges, the floor grid, points seen through everything, stretched heights, and **Free 360° turning** (on by default). Switch that off to keep the floor level. The line at the bottom shows what is selected, the position of the mouse on the floor and the size of the grid squares.

## Layers, selecting and moving

The **Layers** panel lists every group of measurements, every scan and every 3D object. Each has an eye (show or hide; Alt-click shows only that one) and a lock. Select one or several to set their opacity, zoom to them, duplicate objects or remove them. For a group, the opacity applies to its surface. Double-click a name to zoom to it.

- **Select:** click in the view or in the panel. Shift or ⌘ adds and removes. Shift and drag, or the box button, draws a box: to the right it takes what is entirely inside, to the left everything it touches. A box takes points and objects, not scans.
- **Move:** drag something that is already selected. Everything selected and unlocked moves together, as one step for Undo. Objects joined to a moved object follow.
- **Locks:** measurements and scans start out locked, objects unlocked. Groups worked out by Trilateration can't be moved.
- Behind something see-through (under 60%), solid things are selected first.

## Formats
| | Import | Export |
|---|---|---|
| Point clouds | XYZ/TXT/CSV/PTS/ASC (colour auto-detected), PLY (ascii/binary), PCD (ascii/binary), LAS 1.0–1.4 | CSV, XYZ, PLY |
| Meshes | STL (ascii/binary), OBJ, OFF, PLY, glTF/GLB | STL, OBJ, PLY |
| CAD | STEP/STP, IGES/IGS, BREP (via OpenCascade WebAssembly, loaded on demand), DXF (ASCII: POINT, 3DFACE, LINE, POLYLINE) | DXF (points, edges, surface and text labels on separate layers; `$INSUNITS` set) |

Not supported, with the way around it: **LAZ** and **E57** (convert to LAS/PLY with CloudCompare), **DWG**, **FBX**, **SKP**, **IFC**, **RVT** (export STEP, STL, OBJ or DXF), PCD `binary_compressed`.

- STEP, IGES and BREP are tessellated to triangles, so curved parts become flat facets. Units are assumed to be mm (the app doesn't read the file's unit setting).
- File units and up-axis can be changed after importing (glTF is read as metres, Y-up; DXF reads its unit header; LAS as metres; everything else as your project unit).
- Huge LAS/UTM coordinates: tick **move to origin** (it turns on automatically above 100,000).
- The point display is capped at 1.5 million points per layer. Original files are stored with the project.
- Turning a scan into measurements: tick **click cloud to add measured points** (snaps to the scan), or press **Box corners** / **Sample key points** (spread evenly over the shape; scanner noise can add odd points, so check them).
- **Colour** menu: file colours/flat, or colour the cloud and meshes by Z (height), X or Y with a viridis, rainbow, cool–warm or grey ramp. A legend with the min and max appears in the corner. The ramp always spans the imported object's own range.
- Exports use the units and up-axis you pick next to the button.

See `RESEARCH.md` for the method comparison and next steps.

## Projects, saving and files
- **Everything is saved on this device as you work.** Each project has its own record, so starting, opening or merging one can never overwrite another. The chip in the top bar shows the last save and turns red if the browser refuses.
- **Projects** lists them all: open, merge into the open project, copy, delete (with undo and a Deleted list) or go back to an **earlier version**. A version is kept every couple of minutes while you work and before anything big. The newest 30 are kept, plus one for each older day.
- **Save to file** (⌘S / Ctrl+S) writes one `.cota` file with the project *and its original scan files*. A file is only ever written when you press this. Before writing, Cota checks that the file still holds this project; afterwards it reads the file back. In Safari and Firefox the file is downloaded instead. ⇧⌘S saves a new file.
- A `.cota` file is an ordinary zip: `project.json` plus a `scans` folder. Older `.json` projects still open and are never modified.
- If the same project changes in two windows at once, both versions are kept.
- Snapshots from the first version of the app are brought in automatically the first time.
- Projects belong to one browser and one address (for example `localhost:8766`). Clearing site data removes them, so save important work to a file.

## Merging
- **Scans:** add two or more (drop them on the view). Under **Scan**, choose what to line up with, press **Click matching spots**, click the same 3 or more corners on both, then **Done**. Cota aligns and fine-tunes the fit, and tells you if the clicks contradict each other. **Combine visible scans into one** makes a single cloud; the originals are only hidden.
- **Projects:** press **Merge** in Projects, or drop a project file on the view. Units are converted and everything stays editable. Both kinds of merge can be undone.

## 3D objects

The **Objects** tab puts 3D models (furniture, machines, a kitchen) in the same space as the measurements and scans. Read: GLB, glTF, OBJ, STL, STEP, IGES, BREP, OFF, PLY and DXF with surfaces. GLB keeps its own colours and pictures. OBJ comes without its separate picture files, and compressed GLB (Draco, KTX2, Meshopt) cannot be read.

- **Move it in the 3D view.** Click an object, then drag it. Several selected objects move together. The orange ball turns it (hold Shift for steps of 15°), the blue arrow lifts it. In a side or front view, dragging follows the view. **Lock in place** also stops it there.
- **Exact numbers.** Type position, turn, tilt, width, depth and height. **Put its … corner on …** places a corner or the middle of the underside exactly on a measured point.
- **Match with measured points.** The most exact way to place an object: pick a spot on it, then the measured point it belongs to. One point sets the position, two also the direction, three also a lean (tick *It may lean*). **Line up with the points** moves it, and each spot shows how far off it is. **Size** decides who is right: *Keep the model's size* for CAD drawings (the default for STEP, IGES and BREP), or *Set by my measurements* for photo scans, whose size is often wrong (the default for other files). The size changes by the same factor in all directions; a scan that is bent or stretched stays so, and shows as spots that are off. If you correct a measured point later, press the button again.
- **Connect objects.** The same menu lists the top and bottom corners and middle of your other objects, so a lamp goes on a table or two cabinets end up corner to corner. The object then **moves together with** the one it was put on; choose *nothing* to let it go. A locked object does not move along.
- **Wrong size or lying down?** Choose the unit the file was made in, or press **Stand it up**.
- **Look.** One colour for the whole object, opacity, or back to the original colours. **Undo** goes back step by step, see [Keyboard](#keyboard).
- **Saving.** The model file is never changed. Your changes are stored in the project, and Save to file includes the original models. Objects come along in merges, the printout and STL, OBJ, PLY and DXF exports.
- The shape itself and single parts of a model cannot be edited. A figure with a skeleton is frozen in the pose of the file.

## Code
`index.html` is the app, `app.css` its styles, `store.js` the project library and file format, `merge.js` merging and scan fitting, `registration.js` alignment from matches, `survey.js` station geometry, `laser.js` the laser messages, `objects.js` placing 3D objects, `calibrate.js` the tripod calibration, `history.js` undo and redo, `triangulate.js` surfaces between points, `matrix.js` the maths behind Verify, `importers.js` file formats, `field.html` the phone page.

## Regression tests

Run `node --test tests/*.mjs` to check saving, project files, merging, station geometry, conflicts, independent calibration, import units and scan registration. After changing a `.js` file or `app.css`, run `node tests/versions.test.mjs --write`, so browsers fetch the new version instead of an old saved copy.
