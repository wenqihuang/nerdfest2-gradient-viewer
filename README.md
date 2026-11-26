# Gradient Coil Viewer

Interactive 3D viewer of the three-axis gradient coil our team built at portableMRI NerdFest-2
(CUHK-Shenzhen, 20 to 23 November 2026): X, Y and Z formers printed in white PLA, wound with Litz wire, locked
together by two end rings. It walks through the talk in seven chapters (dimensions, coil simulation, design, build,
measurement) and runs as one self-contained HTML file with no network access.

`index.html` is the built page. Open it from disk or serve the folder; GitHub Pages publishes it as is.

On phones, upright screens and windows narrower than 900 px the page is laid out at 1024 x 576 and scaled to fit,
letterboxed, so every view keeps its 16:9 layout; an upright phone also gets a button that asks to turn it (Android:
full screen and landscape lock; elsewhere a prompt).

## Layout

| Path | What |
|---|---|
| `src/main.js`, `src/template.html` | Viewer code (three.js r170) and page |
| `data/` | Packed meshes, wire centre lines, field maps and CoilGen sweeps (input of the build) |
| `assets/` | Event logo, Gradient Coils tile, pyCoilGen logo |
| `media/` | Photos and clips shown beside the model |
| `tools/build_viewer.mjs` | Compresses the meshes, bundles three.js with the viewer code and inlines everything |
| `embed_demo.html` | How the viewer goes into a slide deck inside an iframe |

## Build

    npm install          # three 0.170.0, meshoptimizer 0.22.0, esbuild 0.24.0
    npm run build        # writes index.html

`data/` was produced in the design project from the CAD parts and wire paths by `pack_viewer_data.py`,
`field_maps_for_viewer.py`, `field_volume_for_viewer.py` and `pack_sweep_for_viewer.py`; it is kept here so the page can
be rebuilt without that project.

## URL options

`index.html#view=plates&ui=min&bg=none` and so on. `view` picks a view, `ui` is `full`, `min` or `0`, `theme` is `dark`
or `light`, `tour=1` steps through the views on its own, `order=talk` limits the arrow keys to the views of the talk.
The full list is at the top of `src/main.js`.
