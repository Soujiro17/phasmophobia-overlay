# External asset permission and provenance record

Recorded 2026-08-30 for the authorized repository testing scope. The user
authorized testing of these externally sourced assets in the local application
and current checkout; that authorization does **not** establish approval for
production redistribution, installer inclusion, or relicensing. Every entry is
therefore kept as `external-permission-required` with `redistributable: false`
in `assets-manifest.json` until a rights reviewer records production approval.

## Canonical sources

The requested site is the deployed presentation of the public source
repository:

- Site: <https://tybayn.github.io/phasmo-cheat-sheet/?lang=es>
- Canonical repository: <https://github.com/tybayn/phasmo-cheat-sheet>
- Pinned revision: `ae543a7a5eae200e53b478e5068ed5f5c53f694b`
- Pinned tree: <https://github.com/tybayn/phasmo-cheat-sheet/tree/ae543a7a5eae200e53b478e5068ed5f5c53f694b>

The SVGs in this checkout are self-contained local wrappers around the exact
source PNG bytes. Their checksums below are the checksums of the reviewed local
files; source PNG checksums are included to make the derivation reproducible.

| Asset ID              | Immutable source URL                                                                                                            | Exact source/version                                                                                                         | Source PNG SHA-256                                                 | Local reviewed file SHA-256                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `ghost-spirit`        | <https://raw.githubusercontent.com/tybayn/phasmo-cheat-sheet/ae543a7a5eae200e53b478e5068ed5f5c53f694b/imgs/flicker_ghost.png>   | `imgs/flicker_ghost.png` at `ae543a7a5eae200e53b478e5068ed5f5c53f694b`; embedded in `assets/icons/ghost-spirit.svg`          | `9f93bfd2cabd91734597f744b7b82679b439d3beaa32318da022ed06c987cf14` | `7b123935426906315b5b8ca35ba44a46ee1f1ef23a77a0d181f56883cc12e10f` |
| `evidence-spirit-box` | <https://raw.githubusercontent.com/tybayn/phasmo-cheat-sheet/ae543a7a5eae200e53b478e5068ed5f5c53f694b/imgs/spirit-box-icon.png> | `imgs/spirit-box-icon.png` at `ae543a7a5eae200e53b478e5068ed5f5c53f694b`; embedded in `assets/icons/evidence-spirit-box.svg` | `2a57abcf931bc70258dee92bef678a8d6099859c5329002c5b488267c4b0aa65` | `63a9527e6dcd97fc1c2984747a54682f81b0ce5543f7bde775580b7193f3e35a` |
| `evidence-emf`        | <https://raw.githubusercontent.com/tybayn/phasmo-cheat-sheet/ae543a7a5eae200e53b478e5068ed5f5c53f694b/imgs/emf5-icon.png>       | `imgs/emf5-icon.png` at `ae543a7a5eae200e53b478e5068ed5f5c53f694b`; embedded in `assets/icons/evidence-emf.svg`              | `2cf44912633d3d68599f8f9dcd619e4e09c8ca9fbd2c7415eb189153b75aa53d` | `4a805523fe6b96e4442805590c1168930b98520200b08dd8fddcff94bdd1c9b6` |

The source repository's README states that Phasmophobia/game assets are
excluded from its AGPL license and require separate permission. The repository
also credits map images to Fantismal and links the album from its pinned
`index.html`: <https://github.com/tybayn/phasmo-cheat-sheet/blob/ae543a7a5eae200e53b478e5068ed5f5c53f694b/index.html#L868>.

## Unresolved required map

`map-training-ground` remains the existing local required SVG with observed
SHA-256
`3e05403d0846751f54993b9c09082fd79196a35bfda596e7584c0ac5a2247f75`.
The credited source is <https://imgur.com/a/iEI0tJo> (album embed:
<https://imgur.com/a/iEI0tJo/embed>), but inspection of the album and the
canonical repository found no Training/Warehouse map. The source site describes
Training as a special Warehouse location, while its map credit points to the
playable-location album; no equivalent is claimed here and no different map is
substituted. This asset is explicitly unresolved and remains gated pending a
source-identifiable, permission-reviewed Training/Warehouse asset.

## Rights decision

| Asset ID              | Test authorization                                    | Production installer redistribution | Evidence/reviewer                                                               |
| --------------------- | ----------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------- |
| `ghost-spirit`        | Authorized by the user for local application testing  | `PENDING`                           | User authorization recorded 2026-08-30; separate rights review required         |
| `evidence-spirit-box` | Authorized by the user for local application testing  | `PENDING`                           | User authorization recorded 2026-08-30; separate rights review required         |
| `evidence-emf`        | Authorized by the user for local application testing  | `PENDING`                           | User authorization recorded 2026-08-30; separate rights review required         |
| `map-training-ground` | Existing fixture may be exercised in local tests only | `PENDING/BLOCKED`                   | No canonical equivalent identified; source mapping and rights evidence required |
