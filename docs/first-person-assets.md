# First-person scene assets

The first-person office bundles locally cached [Poly Haven](https://polyhaven.com/license) assets under `apps/web/public/assets/fpv/`. Poly Haven publishes these assets under CC0; Little HQ does not fetch them at runtime. The 1K material/model variants and 2K HDRI keep the first vertical slice's download bounded. File contents were checked against the MD5 hashes supplied by the Poly Haven files API when downloaded on 2026-09-27. This provenance is for maintainers; it does not change Little HQ's all-rights-reserved source licence.

| Asset | Use | Source |
| --- | --- | --- |
| Modern Arm Chair 01 | CEO guest chair | https://polyhaven.com/a/modern_arm_chair_01 |
| Sofa 02 | CEO seating | https://polyhaven.com/a/sofa_02 |
| Potted Plant 02 | CEO and department greenery | https://polyhaven.com/a/potted_plant_02 |
| Desk Lamp Arm 01 | CEO desk fixture | https://polyhaven.com/a/desk_lamp_arm_01 |
| Stationery Supplies | pens and desktop props | https://polyhaven.com/a/stationery_supplies |
| Wood Floor | timber floor material | https://polyhaven.com/a/wood_floor |
| Walnut Veneer | cabinetry and trim material | https://polyhaven.com/a/walnut_veneer |
| Plastered Wall 02 | wall material | https://polyhaven.com/a/plastered_wall_02 |
| Canary Wharf | exterior light and city backdrop | https://polyhaven.com/a/canary_wharf |

Every `.gltf` model keeps its `.bin` and referenced texture files beside it. Do not move or rename an include without updating the glTF paths. No branded television, show, or game assets are included.

## Additional Poly Haven assets (2026-09-28)

Same CC0 licence, 1K glTF / 2K HDR, MD5-checked against the Poly Haven files API: Book Encyclopedia Set 01, Potted Plant 04, Mid Century Lounge Chair, Modern Coffee Table 01, Modern Ceiling Lamp 01, Wall Clock, Office Notepads, Binder Notebook, Ceramic Vase 03, Standing Picture Frame 01, Drawer Cabinet, Planter Box 01, Classic Laptop, Side Table 01 (`https://polyhaven.com/a/<name>`). Window views: [Fouriesburg Mountain Lookout 2](https://polyhaven.com/a/fouriesburg_mountain_lookout_2) for **mountains** and [Illovo Beach Balcony](https://polyhaven.com/a/illovo_beach_balcony) for **coast**.

## People

`apps/web/public/assets/fpv/people/*.glb` are eight office workers generated with [MPFB 2](https://github.com/makehumancommunity/mpfb2) v2.0.17 in Blender 5.2 (official macOS build; the Nix package may need a long source build) using only CC0 [MakeHuman asset packs](https://static.makehumancommunity.org/assets/assetpacks.html): `makehuman_system_assets`, `suits01`, `suits02`, `shoes01`, `system_clothes_materials01`. The characters use MPFB's `game_engine` rig, a once-subdivided body (applied first in the stack so the rig still deforms it) and 2K skin / 1K other JPEG textures at quality 88. At runtime skin gets a warm sheen, cloth a fibre sheen, hair/brows/lashes alpha-to-coverage edges, and each person a soft contact shadow; the scene uses Neutral tone mapping. MPFB's code is GPL, but its output characters and these asset packs are CC0; no GPL code ships in Little HQ. `scripts/assets/make_people.py` regenerates them: install MPFB as an extension into an isolated `BLENDER_USER_RESOURCES`, link the unpacked packs into its `data/` directory, then run `blender -b --factory-startup --python scripts/assets/make_people.py -- <out-dir>`. Poses are procedural in `apps/web/src/people.tsx`; no motion-capture data is bundled.

## Budgets and rules

Only CC0 (or original) assets ship; each addition is recorded here with its source and bundled locally, never fetched at runtime. Formats: glTF with 1K JPEG textures for props, 2K HDR for window views, GLB with 1K skin / 512 px clothing textures for people. Budgets: a person under 5 MB and about 35k triangles; a prop under 3 MB and 70k triangles (heavier assets were removed); total `assets/fpv` under 100 MB. At runtime, people beyond 24 m and department set dressing beyond about 14 m from the room edge are hidden, a pool of six point lights follows the camera, and at most four passive terminal previews run. The ` readout reports draws, triangles and frame times for measuring changes.

Measured 2026-09-28 on the maintainer's Apple Silicon Mac in headless Chrome (Metal ANGLE, 1400×860, device pixel ratio 1) with the 14-desk synthetic demo: 60 fps with a worst frame of 18 ms in the CEO office, the hall and a department; 1.4k–2.3k draw calls and 2.7M–3.6M triangles per frame including shadow passes. The packaged WebKit window and higher pixel ratios are not yet measured.

Window views use Poly Haven's tonemapped 8K JPEG of the same three HDRIs (`assets/fpv/views/`, MD5-checked; the two 16K sources were downsampled to 8192 px) as a sharp background; the 2K HDRs still light the scene.


Performance note (2026-09-30): `potted_plant_02`, `book_encyclopedia_set_01`, `desk_lamp_arm_01` and `drawer_cabinet` were decimated in Blender (ratios 0.2, 0.25, 0.45, 0.5) to keep the whole office near 1.8M triangles. People do not cast shadow-map shadows (a soft contact shadow grounds them) and the shadow map refreshes every four seconds. Measured 60 fps, worst frame 18–21 ms, 1400×900 headless Chrome on Apple Silicon, demo office with 14 desks.

Added 2026-09-30 from [Poly Haven](https://polyhaven.com) (CC0): `dartboard` (Satyaki Mandal) and `bar_chair_round_01` (Dairon Sanchez), 1K glTF. The espresso machine, gong, hoop, globe, inbox trays, services board, clerk kiosk and confetti are built from primitives in code.
