# Studio photo workspace

Open `/drawloom/photo-workspace/` from Studio's **Photo workspace** control. `/drawloom/portrait-shader/` opens the same workspace. Neither route uses the earlier hand-spelled face prototype.

## Construction before extraction

The default route is photo → selected-person cutout → fitted head forms and planes → selected visible structure and bounded value regions → native text. **Generate all portraits** uses the same controls and pipeline for every crop. No identity-specific branch or prewritten face is selected.

The single-view drawing prior is deformed by the current MediaPipe landmarks. Canonically oriented facial-surface triangles provide facing, depth and occlusion; hidden jaw and eye segments are excluded. A robust fit to broadly skin-covered plane patches estimates illumination. Plane ownership, openings, overlaps and supported folds decide which facial lines survive. Broad plane changes remain values rather than emitting the complete wireframe. This is estimated construction from one photo, not a calibrated anatomical scan or a claim of universal Asaro-head accuracy.

**Fit planes & select structure** exposes the intermediate result before encoding. Fitted plane values, Plane-selected lines, Foreground material evidence, and the head/facial-hair mask are selectable study views and exportable guides. The plane diagnostic windows its display contrast over the fitted range and shows inferred geometry beneath foreground materials; saved physical values and actual shadow decisions retain their original scale. **Fit and inspect 3D head planes**, photo pins and numeric corrections change the same saved construction consumed by generation. Generate again after editing the construction.

Photo edges are extracted after the plane study. The bundled MIT TEED model supplies proposals for foreground hair, clothing and material outside facial structural ownership. Material evidence compares the photograph against expected skin-plane values, with texture and protected-feature gates; it can still confuse accessories, albedo and illumination. Facial hair must remain foreground material. Photo contours only, Photo values, and Already prepared line art remain explicit comparison inputs.

The pinned STNK20 encoder articulates the selected input as proportional-font native text. Its trained alphabet omits several useful eye glyphs, so a separate geometry-conditioned eye/brow word planner reserves its footprint before encoding. It uses visible lids, source-supported iris mass, blink state and measured glyph ink; it does not relabel learned weights. Unresolved eyes are reported rather than treated as successful likenesses. Neither encoder nor planner establishes AAHub-quality output for arbitrary faces.

**Inspect eye construction and row phases** shows the actual Generate target against measured native candidates: source-supported lid/iris/pupil, native row boundaries, accepted passages in green and closest rejected ink in red. It exports the same diagnostic PNG. Whole cooperating upper/lower passages may span two rows; glyphs retain their actual font shape. Numeric coverage is diagnostic, not visual approval.

Exact model revisions, checkpoints, weights and licenses are bundled under `public/models/`. This uses the public learned renderer credited by AAHub; AAHub's current private production configuration has not been established. Models run in the browser. Runtime assets may be fetched from documented CDN endpoints; source photographs are not uploaded to a server.

## Controls and saved output

**Upload source photo** proposes individual crops. Source orientation applies a quarter-turn on import. Large photographs retain their original data and use a longest-side 2400 px working copy. **Export original crop** maps the crop back to original pixels and orientation. **Import capture photo** reads the original Photo layer from a Drawloom packet; it does not reuse its previous artwork.

Crop each person, then **Isolate selected person**. Pick person, Erase mask, Restore mask and Undo mask stroke correct difficult boundaries. Face & shoulders framing includes retained hair/headwear. Rows sets the footprint; width remains within the encoder's 640 px limit. Native glyphs are never stretched.

Native text uses Studio's actual Saitamaar font at 16 px with 17 px rows. The encoder's 18 px input rows receive aspect compensation. Gap serialization uses the native profile's full spaces and measured Unicode pixel spaces, preserving each existing ink word's integer pen position with zero shift. The exported TXT renders the PNG. Raw model text, planned words and exact prepared input remain saved for diagnosis. Matching advances does not prove parity with the upstream atlas's undocumented rasterizer.

Plane shadow tone adds bounded native passages in connected fitted shadow regions relative to the subject's own skin-plane median. Hair shadow detail and Hair vocabulary add fields inside dark source pixels of semantic head/facial-hair masks. **Follow source hair flow** uses averaged texture orientation inside those material regions to choose native directional courses; low-coherence regions retain a neutral field. Tone respects existing ink positions and protected corridors. **Apply tone to all** applies shared settings to saved outlines; it does not rerun structural analysis.

**Save workspace** retains original/working photographs, crops, masks, corrections, structure records, guides, raw/native text and controls. **Export Studio project** retains editable text and registered source, cutout, values, contours, plane/structure/material guides. Embedded **Create project in Studio** uses a source-checked message. In a separate tab, use Studio's **Photo workspace → Open prepared photo project**. It validates the document, persists the previous project, checks concurrent edits, and opens/persists a new project through Studio's normal controller.

Studio vocabulary/reference controls open its actual authoring surfaces. No injected script, private layout harness or direct project-store write authors these images. Imported text remains a draft to inspect at native size beside the original. Animation, temporal coherence and general portrait quality are not established by format checks.

## Local use

Development: `npm run dev -- --hostname 127.0.0.1 --port 3002`.

Production static export: `npm run build`, then in PowerShell `$env:PORT='3001'; npm run serve:static`.

Pure format/crop/document checks: `npx tsx --test scripts/test-photo-workspace.ts`. Type checks and production builds verify implementation; inspect actual PNG/TXT for artwork quality.


## Checkpoint verdict — 2026-11-24

The operator authorized committing this starting point, but explicitly stated
that it has not reached the supplied references' quality as a general filter.
This is a development checkpoint, not accepted AAHub-quality output.
Open-eye iris weight, consistent brows, hair grouping, connected contours and
form-following clothing tone remain below the target. The independent front
portrait and turned recording still contain unresolved eye construction.
The target is a reusable filter for different faces, expressions and views;
matching one pose, lowering numeric gates or hand-correcting these samples does
not meet it. The latest supplied portrait references set the quality target;
source photos, saved projects and private reference images are retained only in
private Shallot's checkpoint directory.

## Export and Studio implementation reference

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
to native paper. Dense selected contours are retained losslessly with a bounded
DEFLATE record and raw source hash. The head-plane image is a raster guide;
editable 2D pins and 3D head vertices remain owned by the photo workspace.

Photo/geometry/mask/settings changes retain native text and mark it stale.
Stale artwork cannot be exported until reconciled. Regenerating manual text
keeps it and offers a separate candidate with an explicit Apply action.
Point and surface edits have Undo/Redo. The labelled corpus panel verifies the
complete accepted native TXT and its spans before attaching a reference;
whole eye groups face the normal geometry/paper admission tests. Other regions
remain manual references, and unsuitable eye groups are not silently cropped.

The UI's native Studio export also carries the full editable `portraitWorkspace`
(40 MiB maximum). In updated Studio, choose Tracing → **Export editable portrait
workspace**, then **Reopen workspace** here to continue with its source photo,
mask, geometry, references and current native text. Multi-frame projects or
changed source registration require reconciliation instead of silent transfer.
Project/workspace files contain the source photos; TXT/PNG artwork excludes guides.

For local corpus access, start Studio's `tools/hatch-studio/portrait-dev.py`
on loopback port 3037 with its corpus directory. Run this app on port 3017 with
`NEXT_PUBLIC_DRAWLOOM_PLANES=1` and
`DRAWLOOM_LOCAL_CORPUS_ORIGIN=http://127.0.0.1:3037`. These development rewrites
are not a static deployment. The file handoff is complete for the tested
single-portrait registration; embedded send/acknowledgement is still unfinished.

Run `npm run test:photo`. Set `STUDIO_SOURCE_ROOT=/path/to/shallot` for the extra
test that opens the actual exported document through Studio's native consumer,
checks roles/group movement and the editable return workspace. Canvas
IO is simulated in that test; it does not establish visual quality or a manual
tutorial recording.
