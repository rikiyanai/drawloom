# drawloom

Upload a portrait for direct landmark traces, a face-mesh wireframe, value reduction, measurement guides, and shape studies. Runs in-browser, no backend, no upload.

[Open Drawloom](https://rikiworld.com/drawloom/)

![Drawloom pre-alpha demo](demo.gif)

## Overlays

| Overlay | Category |
|---|---|
| Face-oval landmark trace | Construction |
| Face centerline landmark trace | Construction |
| MediaPipe face-mesh wireframe | Structure |
| Eye-line + plumb + thirds grid | Geometry |
| Notan (2/3-value reduction) | Value |
| Edge map / squint / silhouette | Shape |

The default layout places the portrait/webcam beside a 3D skull reference at the detected head angle. The skull is deliberately separate; Drawloom does not claim anatomical registration to the subject.

Webcam mode also includes a guided five-angle capture. It checks measurable pose, framing, even lighting, image sharpness, facial motion, and a relaxed expression before automatically storing each clean camera frame. Overlays are not baked into the captured set.

Open **Study board** to select an enlarged frozen shot with overlays, rename and switch sessions, reorder photos, or choose a grid/strip layout. Captures and session edits save automatically in this browser’s IndexedDB. Use **Save shot** for a clean JPEG or **Export contact sheet** for a labeled PNG of the current arrangement. Use **Back up session** to download a portable JSON file containing photos, measured poses, order, and layout. **Import study** restores it as a new session without replacing existing studies (40 MB limit). Backups include your photos; keep them wherever you normally store private images. Device storage is local, not a cloud backup; storage failures are shown in the app. **Capture / retake** returns to the active set in webcam mode; clicking a captured thumbnail retakes that angle without removing the old shot until its replacement is ready.

Overlays live in `src/lib/overlays/`. Add one by exporting an `Overlay` and registering it in `registry.ts`.

## Hatch Studio underdrawing export

In upload mode, **export for Hatch Studio** downloads a `drawloom.underdrawing.v1` packet: every overlay rendered alone on a transparent PNG at one shared size, the photo, head yaw/pitch/roll and the MediaPipe frame packet. In Hatch Studio, switch to **Draw · edit text**, open **Tracing** and import the `.json`; each layer becomes its own aligned tracing guide, and guides never enter the exported text.

The same export runs headless (the photo stays on your machine; only the MediaPipe wasm and model are fetched from their CDNs):

```bash
npm run build
npm run export:underdrawing -- portrait.jpg --out ./underdrawing --param edges.mode=1 --param notan.levels=3
```

Options: `--width N` (default 1024, max 2048), `--only ovoid,doveline,notan`, repeatable `--param overlay.key=value`, `--no-photo`, and `--url` to use a running dev server. Each image writes `<out>/<name>/packet.json`, `pose.json` and `layers/<overlay>.png`. Sobel edges are exported as dark lines on white so they multiply cleanly onto paper. Scripts can also call `window.drawloom.exportUnderdrawing()` once `window.drawloom.status()` is `ready`.

## Native portrait handoff to Studio

The `photo-workspace/` route provides selected-subject masking, mask painting,
estimated head corrections and native text export. Its Studio document now
assigns explicit Photo / Planes / Pen / Tone / Reference roles to guides and
links the derived guides to the original-crop layer. Studio can filter those
views and transform the source group without separating its registered guides.
The native text remains independent artwork; moving guides does not regenerate
or silently move corrected text.

The versioned `editor.photoStudy` record retains pose, point corrections,
surface edits, source image size, crop and trace region. Source size refers to
the working image passed to export; crop is in working-image coordinates, trace
region and pose are in crop coordinates, and guide rasters are already mapped
to native paper. Save the full Drawloom workspace for re-editing: native export
is not a complete workspace round-trip, and the head-plane image is a raster
guide rather than editable Studio vertices.

Run `npm run test:photo`. Set `STUDIO_SOURCE_ROOT=/path/to/shallot` for the extra
test that opens the actual exported document through Studio's native consumer,
checks roles/group movement and reopens retained construction metadata. Canvas
IO is simulated in that test; it does not establish visual quality or a manual
tutorial recording.

## Stack

Next.js 16 + React 19 + TypeScript, Tailwind v4, `@mediapipe/tasks-vision` Face Landmarker, Zustand.

## Run

```bash
npm install
npm run dev
```

Open http://localhost:3000/drawloom/.

## Deployment

Pushes to `main` build and test the static export, then publish it automatically to [Drawloom](https://rikiworld.com/drawloom/). Pull requests run checks without publishing. See [deployment and rollback](docs/DEPLOYMENT.md). The public `build-info.json` records the deployed source commit.

## Roadmap

- Validate landmark-derived guides across front, three-quarter, and profile views
- Improve skull comparison framing without implying anatomical registration
- Add new construction or anatomy aids only with a cited model and visual validation set

## License

MIT
