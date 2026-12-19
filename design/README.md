# OpenSkydive mark and icons

The chosen mark (founder 2026-12-15, second pick) is `g-split-ring`: a vector redraw of the founder's raster
references (`reference/g-split-ring-pointer.png`, `reference/g-split-ring-check.png`), a thick ring cut into two half
rings on a black tile. Each half runs white, peach and orange with a red glow on its inner edge. The centre has two
states (founder 2026-12-16): at rest a white rounded pointer, the cursor (app icon, companion, menu bar); while the
command bar is open the Dock tile shows a white disc with a dark check instead. Concepts A to F are kept for reference.
Everything here is generated from code; edit `src/` and re-render, never hand-edit a PNG.

## Files

| Path | What | Used by |
|---|---|---|
| `concepts/<id>.svg/.png` | Seven concepts on their own tile, 1024 px | founder choice |
| `concepts/<id>-<light/dark>.svg/.png` | The same mark on the opposite tile | founder choice |
| `icon/OpenSkydive.icon`, `icon/OpenSkydive-open.icon` | Icon Composer documents (`src/icon-doc.js`): ring and pointer layers only, no tile; macOS draws the tile, its Liquid Glass edge and the looks: white tile with an ink ring run and ink pointer in light mode, black tile with the white run and white pointer in dark (founder 2026-12-16) | `app/build.sh` compiles the first with `actool` (`Assets.car`, `CFBundleIconName`) |
| `icon/OpenSkydive-open-{light,dark}.png` | The open document rendered by `ictool` on the 1024 grid, one per appearance | Dock tile while the command bar is open (`AppIconOpen-*.png`, `DockTile.swift`) |
| `icon/OpenSkydive.svg`, `icon/OpenSkydive-1024.png` | Chosen concept as a macOS app icon: 824 px continuous-corner tile on the 1024 grid (100 px margin), 10 px drop shadow | app bundle, README |
| `icon/OpenSkydive-open.svg`, `-open-1024.png`, `-open.icns` | The same icon with the check (open state) | fallback when the bundle has no `AppIconOpen-*.png` |
| `icon/AppIcon.appiconset/` | 16 to 512 pt at @1x and @2x with `Contents.json` | `app/` asset catalog |
| `icon/OpenSkydive.icns` | `iconutil` build of the same set | `app/` bundle when `actool` or the `.icon` is missing |
| `glyph/companion.svg`, `glyph/companion-{64,128,256}.png` | Mark on a dark coin, transparent around it | HUD cursor companion |
| `menubar/MenuBarTemplate.svg`, `MenuBarTemplate.png`, `MenuBarTemplate@2x.png` | Monochrome ring with pointer, 18 pt | `NSStatusItem` image (`isTemplate = true`) |

## Concepts

| Id | Petals | Loop | Centre | Tile |
|---|---|---|---|---|
| `a-petal-loop` | 24 narrow, across the loop | round | white, ink edge | dark |
| `b-ribbon` | 18, along the loop, multiply | tall | ink, white edge | light |
| `c-twin-bloom` | two 7-petal rosettes, one per lobe | two blooms | white, ink edge | dark |
| `d-wide-glass` | 12 wide, along the loop | wide and flat | frosted glass | midnight |
| `e-petal-ring` | four lenses in a pinwheel ring (`src/bloom.js`) | open centre | dark navy, blurred, glowing | charcoal |
| `f-swirl-orb` | eight translucent spiral ribbons in a glowing fiery orb (`src/orb.js`) | orb | dark burgundy, rounded | deep burgundy |
| `g-split-ring` (chosen) | two half rings, white to red, cut at about 37° and 217° (`src/ring.js`, data in `src/ring-data.js`) | ring with a stepped inner edge | white pointer; open state: white disc with a dark check | black, grey bevel |

The icon, glyph and menu-bar image are rendered from `g-split-ring`. `site/assets/` carries copies of the 512 px icon,
the 64 px favicon and `companion-128.png`; copy them again after a re-render. In Orca, "Change Project Icon" accepts
`icon/AppIcon.appiconset/icon_256x256.png` (PNG, under 256 KB).

## Render

```sh
node design/src/render.js [concept-id]   # default g-split-ring
node design/src/icon-doc.js               # Icon Composer documents and the open-state PNGs (needs Xcode 26+)
node design/src/fit-ring.js               # re-measure reference/g-split-ring-{check,pointer}.png into src/ring-data.js
```

Needs `playwright-core` (set `PLAYWRIGHT_CORE` to its `index.js`) and Google Chrome (`CHROME_PATH`); Chrome runs
headless. `iconutil` builds the `.icns`.

## Originality

The petals, loop geometry, pointer outline and tiles are drawn from scratch in `src/mark.js`. No asset, icon or
visual from Skydive or OpenAI is used; their glass blob was a contrast reference only.
