# de-substitution

A small client-side browser tool for editing organic molecular-crystal CIF files.

**Live site:** https://youthesame.github.io/de-substitution/

## Use

1. Open a local `.cif` file or load the COD 1505994 sample.
2. Click individual atoms, or start dragging on an atom and sweep across neighboring atoms to select or deselect several at once. Dragging from the background continues to rotate the structure.
3. Press **Delete** to remove all selected atoms.
4. Atoms left at the cut boundary are selected automatically. Press **Add H** to add one hydrogen to each selected atom.
5. Press **Export P1 CIF** to download the current structure.

The keyboard **Delete** or **Backspace** key also removes selected atoms. **Escape** clears the selection.

All processing stays in the browser. Files are not uploaded, and the project contains no analytics or telemetry.

## Behavior

- CIF 1.1 atom sites, unit-cell parameters, symmetry operations, and geometry-bond loops are parsed with `@ccp-nc/crystcif-parse`.
- The asymmetric unit is expanded to explicit unit-cell atoms.
- `_geom_bond` records are preferred; missing bonds may be inferred from covalent radii.
- When selected atoms are deleted, the original directions of broken bonds are remembered.
- **Add H** uses a remembered broken-bond direction when available. Otherwise, it places H away from the selected atom's existing neighbors.
- The output keeps the original unit cell and writes all remaining atoms explicitly in space group P1.

Added hydrogen coordinates are geometric and are not energy-minimized. Optimize the exported structure with an appropriate computational chemistry workflow before scientific use.

## Supported scope

Editing is limited to ordered molecular crystals with:

- occupancy 1;
- H, C, N, O, S, F, Cl, Br, and I;
- non-polymeric molecular connectivity;
- hydrogen addition to C, N, O, or S.

Partial occupancy, disorder, unsupported elements, and periodic polymeric connectivity are displayed when possible but are not editable or exportable.

For browser responsiveness, input is limited to 8 MiB, 2,000 source atom sites, 192 explicit symmetry operations, and 5,000 expanded atoms. Distance-based bond inference is skipped above 1,200 expanded atoms.

## Output

The downloaded CIF:

- preserves the original unit-cell lengths and angles;
- uses space group P1;
- writes every remaining atom explicitly;
- includes regenerated bond records and periodic bond symmetry codes;
- omits original refinement, displacement, deposition, and database-identity metadata;
- does not claim to be the original deposited crystal structure.

## Local development

Requirements: Node.js 20 or later.

```bash
npm install
npm run dev
```

Run tests and build the static GitHub Pages site:

```bash
npm test
npm run build
```

The production site is generated into `docs/`.

## Sample data

The bundled sample is COD entry 1505994, 6,13-bis(methylthio)pentacene.

- Source: https://www.crystallography.net/cod/1505994.cif
- COD revision: 301775, dated 2025-08-18
- Retrieved: 2026-07-23
- COD data license: CC0 1.0 Universal
- Original publication: K. Kobayashi, R. Shimaoka, M. Kawahata, M. Yamanaka, and K. Yamaguchi, “Synthesis and cofacial pi-stacked packing arrangement of 6,13-bis(alkylthio)pentacene,” *Organic Letters* **8** (2006), 2385–2388. https://doi.org/10.1021/ol060679x

The sample was obtained from the Crystallography Open Database, not redistributed from the ACS Supporting Information site. Generated derivatives are not endorsed by COD, the original authors, or ACS.

## Dependencies and licenses

- [`@ccp-nc/crystcif-parse`](https://github.com/CCP-NC/crystcif-parse), MIT License
- [3Dmol.js](https://3dmol.org/), BSD 3-Clause License and bundled third-party notices
- COD 1505994 sample data, CC0 1.0 Universal

See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). The application source is released under the [MIT License](LICENSE).
