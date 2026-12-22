# What Cota is built with

Cota's own code is under the [MIT licence](LICENSE). These parts belong to others and keep their own licences.

| Part | Used for | Licence |
|---|---|---|
| [three.js](https://github.com/mrdoob/three.js) r170 (`vendor/`, except the two files below) | 3D view, glTF files | [MIT](licenses/three.js-MIT.txt) |
| [occt-import-js](https://github.com/kovacsv/occt-import-js) 0.0.23 (`vendor/occt-import-js.js`, `vendor/occt-import-js.wasm`) | Reading STEP, IGES and BREP files | [LGPL 2.1](licenses/LGPL-2.1.txt) |
| [Open CASCADE Technology](https://github.com/Open-Cascade-SAS/OCCT) 7.6, inside occt-import-js | The same | [LGPL 2.1](licenses/LGPL-2.1.txt) with the [Open CASCADE exception](https://github.com/Open-Cascade-SAS/OCCT/blob/master/OCCT_LGPL_EXCEPTION.txt) |
| [Electron](https://github.com/electron/electron) 45.8.2 (Mac app only) | The window around the app | MIT. Its licence, and those of Chromium and its parts, are in the app under `Contents/Resources` |
| `examples/GenericTable_1x2m.step` from the [FreeCAD library](https://github.com/FreeCAD/FreeCAD-library) | Example object | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), unchanged |

occt-import-js is the unmodified published package. Its source is at the link above. It is loaded as two separate files, so you can replace them with your own build: in this folder, or in the Mac app under `Contents/Resources/app/web/vendor` (then sign the app again with `codesign --force --deep --sign - Cota.app`).

The photo notebook in `colab/` downloads its models when you run it. They have their own licences, and some do not allow commercial use. See the [guide](GUIDE.md).
