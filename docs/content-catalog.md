# Catálogo local de investigación (es)

`content/source/fixture-content.json` is a versioned, hand-curated snapshot for
the offline overlay. The source is intentionally a local JSON payload: the
provider never fetches, scrapes, or synchronizes remote content at runtime.

## Provenance

Snapshot ID: `phasmo-es-local-2026-08`, source version:
`spanish-investigation-2026.08.29`, curated and retrieved on 2026-08-29.

The structured source capture and feature inventory is recorded in
`content/source/reference-capture.json`. It records the pinned reference
revision, extraction time, observed data endpoints, and the deliberate
offline scope; no endpoint is contacted by the desktop runtime.

The catalog was independently modelled from the following references, with
short Spanish labels and summaries written for this project:

- Kinetic Games official [Phasmophobia Steam news](https://store.steampowered.com/news/app/739630) for release and roster context.
- The independent [PHASMO.OS field guide](https://github.com/loucxl/phasmo-os) for cross-checking evidence and observable behavior.
- The independent [All Things How Deildegast guide](https://allthings.how/phasmophobia-how-to-identify-the-deildegast-ghost/) for the July 2026 addition and its behavior notes.
- The independent [Destructoid Dayan guide](https://www.destructoid.com/how-to-identify-a-dayan-in-phasmophobia/) for the Dayan evidence combination and behavior notes.
- The independent [Games.GG Obambo guide](https://games.gg/phasmophobia/guides/phasmophobia-obambo-guide/) for state and evidence cross-checking.

These references are functional fact checks only. No source code, markup, CSS,
layout, assets, long text, or data file was copied; the overlay ships only the
local snapshot and existing original-authored placeholder map asset.

## Coverage and confidence

- The snapshot contains all 30 ghost IDs supported by this catalog, seven
  evidence types, thirteen map metadata entries, per-ghost evidence,
  hunt-sanity and speed/line-of-sight fields, and one authored behavior,
  identification tell, confirmation test, elimination test, and tip per ghost.
- `mechanics.evidenceCountByDifficulty` encodes standard, Nightmare, and
  Insanity evidence counts. Rejected evidence is evaluated by the candidate
  engine as an exclusion; the content validator rejects dangling references,
  duplicates, missing supported ghosts, and unsupported ghost IDs.
- `mechanics.timerReference` records the timer/cooldown baseline used by the
  timer package. `mechanics.bpmReference` records the local 1.7 m/s / 120 BPM
  calibration reference and stride assumption.
- Overall confidence is medium. New-ghost behavior, post-patch values, and map
  metadata should be rechecked after game updates; this snapshot is not a
  substitute for manual in-game or release certification.
