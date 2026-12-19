# Native Studio photo construction — 19 December 2026

The shared `studio-engine.ts` adapter retains the artist's saved pose, vertex pins and verified corpus references. `rebuildPhotoGuides` rebuilds planes/selected structure from those corrections without rerunning face detection. The adapter exports labelled-corpus verification and editable vertex coordinates for Studio's existing Tracing controls. Plane-eye compilation receives the selected references; bounded hair and shadow vocabulary settings are explicit generation inputs.

Studio owns source import/background removal, native paper, point dragging, Undo, manual AA brush text, source-bound construction revisions, candidate application, persistence and stale-export blocking. Drawloom supplies construction/generation. Regeneration retains manually edited text and requires explicit candidate application. A manually reconciled drawing can be retained explicitly; this is not likeness approval.

Build:

```sh
node scripts/build-studio-engine.mjs <Studio>/tools/hatch-studio/drawloom-engine
```

`--code-only` skips redundant model copies when the local Studio server serves pinned models from its read-only asset root. Self-contained builds retain the default copy path.

The real Studio UI run imported the original frontal JPEG, removed its background, corrected/dragged a head point, verified two corpus regions against complete native source, generated text, painted new feature glyphs, verified stale export blocking and reopened the downloaded project. No accepted artwork was imported. A 7:47 frame-sampled recording and native exports remain private outside Git. The result is an unfinished new candidate, not an exact reproduction or approved likeness. Studio's `docs/studio/portrait-authoring-audit-20261217/PASS-5-NATIVE-STUDIO.md` records evidence and limits.

Validation: TypeScript no-emit check; 10 Drawloom photo-workspace tests; 21 Studio component tests; real browser import/drawing/save/reopen. Technical passes do not certify portrait quality or close every baseline audit gap.
