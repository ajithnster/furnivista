# Catalogue models

**You normally do not need this script.** Manage catalogue does the same in the browser: choose the GLB in the
product form, and a model over 3 MB (or one the editor would refuse) is optimised automatically, with the result
(size, triangles, removed effects) shown above the 3D preview (`openPlan3D/src/lib/catalog/modelOptimizer.ts`).
Use the script for batches, or to tune the settings.

Manufacturers' GLBs are often too large for a plan (each plan keeps a copy of every model in its last 10 saved
versions, 128 MB in all) or use material extensions the editor's import refuses. `shrink.mjs` makes one importable:

- removes every extension but `KHR_materials_unlit`;
- bakes `KHR_texture_transform` (fabric tiling) into its own texture-coordinate set, so the look stays the same;
- gives textured parts without texture coordinates a plain copy of their material;
- limits textures to `TEX` px (default 512; JPEG unless transparent) and simplifies meshes to about `TRIS`
  triangles (default 50000; `ERR` is the allowed error, default 0.01; `PERMISSIVE=0` keeps hard edges uncollapsed).

```bash
cd tools/catalogue-models
npm i --no-save @gltf-transform/core@4.2.1 @gltf-transform/extensions@4.2.1 @gltf-transform/functions@4.2.1 sharp meshoptimizer
node shrink.mjs in.glb out.glb          # aim for 1.5–2 MB; then upload out.glb in Manage catalogue
```

Check the result in the product form's 3D preview before saving.
