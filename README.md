# de-substitution

A client-side browser tool for removing a terminal substituent from an organic molecular-crystal CIF, capping the cut bond with hydrogen, and exporting the edited structure as an explicit P1 CIF.

**Live site:** https://youthesame.github.io/de-substitution/

## What it does

- Opens a local `.cif` file or the bundled COD 1505994 example.
- Parses CIF 1.1 atom sites, unit-cell parameters, symmetry operations, and geometry-bond loops.
- Expands the asymmetric unit into explicit unit-cell atoms.
- Displays the structure with 3Dmol.js.
- Lets the user choose an atom and one of its bonded neighbors.
- Removes the connected branch on the chosen side of that bond.
- Adds one hydrogen along the original cut-bond direction.
- Exports a minimal, explicit P1 CIF while preserving the original unit cell.

All processing stays in the browser. Files are not uploaded to a server, and the project contains no analytics or telemetry.

## Supported editing scope

The first release deliberately supports a conservative subset of molecular-crystal CIFs:

- ordered structures with occupancy 1;
- H, C, N, O, S, F, Cl, Br, and I;
- a connected terminal substituent attached through one supported single-like bond;
- hydrogen capping on C, N, O, or S.

The app rejects ring cuts, partial occupancy, disorder, unsupported elements, periodic polymeric connectivity, and boundary bonds outside conservative single-bond distance ranges. Bonds absent from `_geom_bond` may be inferred from covalent radii and are marked as inferred in the interface.

For browser responsiveness, input is limited to 8 MiB, 2,000 source atom sites, 192 explicit symmetry operations, and 5,000 expanded atoms. Distance-based bond inference is skipped above 1,200 expanded atoms.

This is a structural editing aid, not a geometry optimizer. Added hydrogen coordinates are geometric and should be optimized with an appropriate computational chemistry workflow before scientific use.

## Output

The downloaded CIF:

- keeps the original unit-cell lengths and angles;
- uses space group P1;
- writes every remaining atom explicitly;
- includes regenerated bond records and periodic bond symmetry codes;
- omits the original refinement, displacement, deposition, and database-identity metadata;
- does not claim to be the original deposited crystal structure.

## Local development

Requirements: Node.js 20 or later.

```bash
npm install
npm run dev
```

Run tests and build the static site:

```bash
npm test
npm run build
```

The Vite base path is relative, so the generated site works under a GitHub Pages project path.

## Sample data

The bundled sample is COD entry 1505994, 6,13-bis(methylthio)pentacene.

- Source: https://www.crystallography.net/cod/1505994.cif
- COD revision: 301775, dated 2025-08-18
- Retrieved: 2026-07-23
- COD data license: CC0 1.0 Universal
- Original publication: K. Kobayashi, R. Shimaoka, M. Kawahata, M. Yamanaka, and K. Yamaguchi, “Synthesis and cofacial pi-stacked packing arrangement of 6,13-bis(alkylthio)pentacene,” *Organic Letters* **8** (2006), 2385–2388. https://doi.org/10.1021/ol060679x

The sample file was obtained from the Crystallography Open Database, not redistributed from the ACS Supporting Information site. Generated derivative structures are not endorsed by COD, the original authors, or ACS.

## Dependencies and licenses

- [`@ccp-nc/crystcif-parse`](https://github.com/CCP-NC/crystcif-parse), MIT License
- [3Dmol.js](https://3dmol.org/), BSD 3-Clause License and bundled third-party notices
- COD 1505994 sample data, CC0 1.0 Universal

See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for details. The application source is released under the [MIT License](LICENSE).
