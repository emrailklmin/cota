# Research: measured points → 3D model

## The core problem
A handful of hand-measured points does not define a surface. Many surfaces fit the same points. Every method either guesses (hull, alpha shape, Poisson) or is told (you connect the points). For measurements a tradesperson will act on, **telling is safer than guessing**.

## Methods
| Method | Good for | Weakness with sparse hand-measured points |
|---|---|---|
| **Convex hull** | Boxes, wedges, any fully convex object. Exact, fast, no tuning. | Fills in every concavity (L-shapes, notches, roof valleys). |
| **Delaunay tetrahedralisation** | Base for the other methods. | Alone it is just the hull split into tetrahedra. |
| **Alpha shapes** | Concave outlines. Generalises the hull, with one "alpha" knob. | Needs tuning. Can leave non-manifold edges. Fails with very few points. |
| **Ball pivoting** | Dense scans. | Holes wherever points are sparse. Not for 8–30 points. |
| **Poisson reconstruction** | Dense, noisy scans with normals. | Needs normals and many points. Invents smooth shapes that don't exist. |
| **Manual edges and faces** | Anything you can describe. Exact. | You do the connecting. |
| **Linear interpolation** (grid, TIN) | Terrain, sloped surfaces as height z = f(x,y). | Only works when the surface is a height field. |

The sources found give a qualitative ranking only. They consistently say Poisson over-smooths sparse data. Alpha complex and ball pivoting are the most consistent, but ball pivoting leaves holes.

## Libraries (JavaScript, runs offline in a browser)
- **three.js** (used): rendering, orbit camera and labels. `ConvexHull` and `ConvexGeometry` come from its examples folder. About 1.3 MB, no build step.
- **Delaunator / d3-delaunay**: very fast, but **2D only**. Good for a height-field (terrain) mode via x,y triangulation.
- **delaunay**, **Tympanum**, **alpha-complex** (npm): n-dimensional Delaunay and alpha complexes. Not tested here. Check maintenance before adopting. They are the likely route to a concave "alpha" mode.
- Heavier, non-browser options if you outgrow this: Open3D (Python, ball pivoting and Poisson), CGAL.
- Labels: three.js `CSS2DRenderer` gives HTML labels over the canvas. The docs list limits, for example it ignores browser zoom other than 100%.

I did **not** find a source on PDF export. I used a print stylesheet instead, which works through "Save as PDF".

## Chosen design
1. You enter x, y, z from one origin. Z is up, as in construction.
2. The convex hull wraps the points automatically. Coplanar triangles merge, so a flat face has no diagonal lines.
3. You add edges and faces by hand for concave shapes.
4. The printout has top, front and side views, a 3D snapshot, a coordinate table and an edge table. The edge table gives length, rise, run and slope angle. Edge lengths serve as a check: a worker re-measures a diagonal and compares it with the sheet.

## Implemented since
- **Alpha mode**: own 3D Delaunay (brute-force empty-sphere test, tiny jitter for ties) plus an alpha filter. An earlier incremental Bowyer–Watson version produced overlapping tetrahedra on near-coplanar input, so I replaced it. Limit: 70 points.
- **Distance input**: spring relaxation with many random restarts to find positions, then alignment to origin/X axis/floor. Plain relaxation got stuck in a wrong shape (4 mm RMS) until restarts went up to 150, so the solver can't find a unique answer if there are too few or badly placed distances.

## Import/export formats
- Parsers for the text, PLY, PCD, LAS, STL, OBJ, OFF and DXF formats are written from the format specs in `importers.js` (no dependencies). glTF uses three.js's `GLTFLoader`, and STEP/IGES/BREP use `occt-import-js` (OpenCascade, about 7.6 MB of WebAssembly). Both are copied into `vendor/`.
- Tested with generated files for every format, a real STEP cube, a 1-million-point PLY (about 0.15 s to load) and export → re-import round trips. Not tested with files from real scanners or CAD programs, or PCD `binary_compressed`, which was left out.

## Possible next steps
- Height-field mode: triangulate in x,y (Delaunator) for terrain or a sloped roof.
- Real unit input such as `5'3"`.
- Measurement-error check: flag edges that disagree with a second measured diagonal.

## Sources
- [Open3D surface reconstruction](https://www.open3d.org/html/tutorial/geometry/surface_reconstruction.html)
- [Ball-pivoting algorithm paper](https://www.cs.hunter.cuny.edu/~ioannis/bpa_tvcg.pdf)
- [Developing Creative AI to Generate Sculptural Objects (compares Delaunay, alpha, ball pivoting, Poisson)](https://arxiv.org/pdf/1908.07587)
- [three.js forum: shrink-wrapping a point cloud](https://discourse.threejs.org/t/making-a-geometry-from-points-how-to-shrink-wrap-a-convex-hull-around-some-points/5753)
- [alpha-complex (npm)](https://www.npmjs.com/package/alpha-complex)
- [three.js CSS2DRenderer docs](https://threejs.org/docs/pages/CSS2DRenderer.html)

## Field entry conventions (Stations sheet)
- Survey data collectors (Trimble Access, Leica, Civil 3D) auto-increment the point number, let the increment be configured, and allow a one-off override that does not break the running sequence. Cota's sheet does the same: the bottom row proposes the next number, a typed name overrides it.
- Sketch-first laser apps (Leica DISTO Plan, Bosch MeasureOn) tie each reading to a line in a drawing instead of a table; they suit floor plans, less a many-spot surface. Cota keeps a table for entry and the map for checking.
- Field-UX guidance for gloved or one-handed use: large touch targets (48-56 px), number pads for numeric fields, minimal typing, continuous silent auto-save. Cota uses 38 px+ inputs at 16 px text, decimal keypads, and saves on every change.
- These are web-search summaries (marketing pages and help files), not hands-on tests of those apps.
