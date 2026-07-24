import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { composition, parseCrystal } from '../src/crystal.js';
import { addHydrogensToSelected, deleteSelectedAtoms } from '../src/simple-editor.js';
import { validateP1Cif, writeP1Cif } from '../src/cif-writer.js';
import { CrystalViewer } from '../src/viewer.js';

const codText = readFileSync(new URL('../public/samples/COD_1505994.cif', import.meta.url), 'utf8');
const methaneText = `data_methane
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_space_group_name_H-M_alt 'P 1'
loop_
_space_group_symop_operation_xyz
'x,y,z'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.5 0.5 0.5
H1 H 0.5629 0.5629 0.5629
H2 H 0.4371 0.4371 0.5629
H3 H 0.4371 0.5629 0.4371
H4 H 0.5629 0.4371 0.4371
`;

function singleAtomCif(cell = {}) {
  return `data_cell
_cell_length_a ${cell.a ?? 10}
_cell_length_b ${cell.b ?? 10}
_cell_length_c ${cell.c ?? 10}
_cell_angle_alpha ${cell.alpha ?? 90}
_cell_angle_beta ${cell.beta ?? 90}
_cell_angle_gamma ${cell.gamma ?? 90}
loop_
_space_group_symop_operation_xyz
'x,y,z'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.5 0.5 0.5
`;
}

function explicitBondCif(type) {
  return `data_bond
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_space_group_symop_operation_xyz
'x,y,z'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.4 0.5 0.5
C2 C 0.5 0.5 0.5
loop_
_geom_bond_atom_site_label_1
_geom_bond_atom_site_label_2
_geom_bond_type
_geom_bond_distance
_geom_bond_site_symmetry_2
C1 C2 ${type} 1.0 .
`;
}

function codStructure() {
  return parseCrystal(codText, 'COD_1505994.cif');
}

function firstMethylthioSelection(structure) {
  const sulfur = structure.atoms.find((atom) => atom.label === 'S1');
  const sulfurNeighbors = structure.adjacency.get(sulfur.id)
    .map((neighbor) => structure.atomMap.get(neighbor.id));
  const methylCarbon = sulfurNeighbors.find((atom) => atom.label === 'C12');
  return new Set([sulfur.id, methylCarbon.id]);
}

describe('COD 1505994 regression', () => {
  it('expands the asymmetric unit and reconstructs molecular bonds', () => {
    const structure = codStructure();
    expect(structure.asymmetricAtomCount).toBe(22);
    expect(structure.atoms).toHaveLength(88);
    expect(structure.bonds).toHaveLength(96);
    expect(structure.components.map((component) => component.length)).toEqual([44, 44]);
    expect(composition(structure)).toBe('C48 H36 S4');
    expect(structure.editErrors).toEqual([]);
  });

  it('deletes attached hydrogens without changing the explicit selection', () => {
    const structure = codStructure();
    const selected = firstMethylthioSelection(structure);
    const result = deleteSelectedAtoms(structure, selected);
    expect(selected.size).toBe(2);
    expect(result.deletedCount).toBe(5);
    expect(result.structure.atoms).toHaveLength(83);
    expect(result.structure.bonds).toHaveLength(91);
    expect(result.retainedBoundaryIds.size).toBe(1);
    const retained = result.structure.atomMap.get([...result.retainedBoundaryIds][0]);
    expect(retained.label).toBe('C1');
  });

  it('adds hydrogen to the selected cut site and exports P1', () => {
    const structure = codStructure();
    const deleted = deleteSelectedAtoms(structure, firstMethylthioSelection(structure));
    const capped = addHydrogensToSelected(
      deleted.structure,
      deleted.retainedBoundaryIds,
      deleted.danglingByAtom,
      1,
    );

    expect(capped.addedCount).toBe(1);
    expect(capped.structure.atoms).toHaveLength(84);
    expect(capped.structure.bonds).toHaveLength(92);
    expect(composition(capped.structure)).toBe('C47 H34 S3');
    const hydrogen = capped.structure.atoms.find((atom) => atom.id === 'hcap1');
    const capBond = capped.structure.bonds.find((bond) => bond.a === hydrogen.id || bond.b === hydrogen.id);
    expect(capBond.distance).toBeCloseTo(1.09, 6);
    expect(capBond.type).toBe('S');

    const cif = writeP1Cif(capped.structure);
    expect(validateP1Cif(cif, 84)).toEqual({
      blockName: 'de_substitution_export',
      atomCount: 84,
    });
    expect(cif).toContain("_chemical_formula_sum 'C47 H34 S3'");
    expect(cif).not.toContain('_cod_database_code');
    expect(cif).not.toContain('_geom_bond_type');
    expect(parseCrystal(cif, 'reopened.cif').editErrors).toEqual([]);
  });
});

describe('viewer drag selection', () => {
  it('samples across the brush area while deduplicating atom hits', () => {
    const lineCalls = [];
    const lineIds = CrystalViewer.prototype.atomsAlongSegment.call({
      hitTest(x, y) {
        lineCalls.push([x, y]);
        return 'atom-1';
      },
    }, { x: 0, y: 0 }, { x: 8, y: 0 });
    expect(lineCalls).toEqual([[0, 0], [4, 0], [8, 0]]);
    expect(lineIds).toEqual(['atom-1']);

    const brushCalls = [];
    const brushIds = CrystalViewer.prototype.atomsAlongSegment.call({
      hitTest(x, y) {
        brushCalls.push([x, y]);
        return 'atom-1';
      },
    }, { x: 0, y: 0 }, { x: 8, y: 0 }, 4);
    expect(brushCalls.some(([, y]) => y !== 0)).toBe(true);
    expect(brushIds).toEqual(['atom-1']);
  });
});

describe('generic CIF input', () => {
  it('reads a simple P1 CIF and infers missing bonds', () => {
    const structure = parseCrystal(methaneText, 'methane.cif');
    expect(structure.atoms).toHaveLength(5);
    expect(structure.bonds).toHaveLength(4);
    expect(structure.warnings).toContain('4 bonds were inferred from covalent radii.');
    expect(composition(structure)).toBe('C H4');
  });

  it('caps every broken bond when several deleted atoms share one retained atom', () => {
    const structure = parseCrystal(methaneText, 'methane.cif');
    const removed = new Set(
      structure.atoms.filter((atom) => ['H1', 'H2'].includes(atom.label)).map((atom) => atom.id),
    );
    const deleted = deleteSelectedAtoms(structure, removed);
    const carbonId = [...deleted.retainedBoundaryIds][0];
    expect(deleted.danglingByAtom.get(carbonId)).toHaveLength(2);

    const capped = addHydrogensToSelected(
      deleted.structure,
      deleted.retainedBoundaryIds,
      deleted.danglingByAtom,
      1,
    );
    expect(capped.addedCount).toBe(2);
    expect(capped.structure.atoms).toHaveLength(5);
    expect(capped.structure.bonds).toHaveLength(4);
    expect(capped.danglingByAtom.has(carbonId)).toBe(false);
  });

  it('chooses distinct fallback directions for repeated hydrogen addition', () => {
    const carbonText = `data_carbon
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_space_group_symop_operation_xyz
'x,y,z'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.5 0.5 0.5
`;
    let structure = parseCrystal(carbonText, 'carbon.cif');
    const carbonId = structure.atoms[0].id;
    let nextHydrogenNumber = 1;
    for (let index = 0; index < 4; index += 1) {
      const result = addHydrogensToSelected(structure, new Set([carbonId]), new Map(), nextHydrogenNumber);
      structure = result.structure;
      nextHydrogenNumber = result.nextHydrogenNumber;
    }
    const positions = structure.atoms
      .filter((atom) => atom.element === 'H')
      .map((atom) => atom.frac.map((value) => value.toFixed(7)).join(','));
    expect(new Set(positions).size).toBe(4);
  });

  it('keeps unsupported two-letter elements intact and blocks editing', () => {
    const cif = `data_silicon
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_space_group_symop_operation_xyz
'x,y,z'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Si1 Si 0.5 0.5 0.5
`;
    const structure = parseCrystal(cif, 'silicon.cif');
    expect(structure.atoms[0].element).toBe('Si');
    expect(structure.editErrors).toContain('Unsupported elements: Si.');
  });

  it('rejects missing atom coordinates', () => {
    const cif = `data_missing
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_space_group_symop_operation_xyz
'x,y,z'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C . 0.5 0.5
`;
    expect(() => parseCrystal(cif, 'missing.cif')).toThrow('missing or non-finite coordinate');
  });

  it('uses explicit identity symmetry instead of an arbitrary equidistant image', () => {
    const cif = `data_periodic_tie
_cell_length_a 2
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_space_group_symop_operation_xyz
'x,y,z'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.0 0.5 0.5
C2 C 0.5 0.5 0.5
loop_
_geom_bond_atom_site_label_1
_geom_bond_atom_site_label_2
_geom_bond_distance
_geom_bond_site_symmetry_2
C1 C2 1.0 .
`;
    const structure = parseCrystal(cif, 'tie.cif');
    expect(structure.bonds).toHaveLength(1);
    expect(structure.bonds[0].shift).toEqual([0, 0, 0]);
  });

  it.each([
    [{ a: 0 }, 'positive lengths'],
    [{ a: -10 }, 'positive lengths'],
    [{ gamma: 0 }, 'between 0 and 180 degrees'],
    [{ alpha: 181 }, 'between 0 and 180 degrees'],
    [{ alpha: 10, beta: 10, gamma: 30 }, 'positive volume'],
  ])('rejects nonphysical unit cells', (cell, message) => {
    expect(() => parseCrystal(singleAtomCif(cell), 'invalid-cell.cif')).toThrow(message);
  });

  it('blocks editing when a bond cycle crosses a unit-cell boundary', () => {
    const cif = `data_periodic_cycle
_cell_length_a 3
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_space_group_symop_operation_xyz
'x,y,z'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.0 0.5 0.5
C2 C 0.333333333 0.5 0.5
C3 C 0.666666667 0.5 0.5
loop_
_geom_bond_atom_site_label_1
_geom_bond_atom_site_label_2
_geom_bond_distance
_geom_bond_site_symmetry_2
C1 C2 1.0 .
C2 C3 1.0 .
C3 C1 1.0 1_655
`;
    const structure = parseCrystal(cif, 'periodic-cycle.cif');
    expect(structure.hasPeriodicShiftCycle).toBe(true);
    expect(structure.editErrors).toContain('Periodic polymeric connectivity is not supported for branch editing.');
    expect(() => deleteSelectedAtoms(structure, new Set([structure.atoms[0].id]))).toThrow('Periodic polymeric connectivity');
  });

  it('allows a finite molecule to cross a unit-cell boundary', () => {
    const cif = `data_boundary_molecule
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_space_group_symop_operation_xyz
'x,y,z'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.95 0.5 0.5
C2 C 0.05 0.5 0.5
loop_
_geom_bond_atom_site_label_1
_geom_bond_atom_site_label_2
_geom_bond_distance
_geom_bond_site_symmetry_2
C1 C2 1.0 1_655
`;
    const structure = parseCrystal(cif, 'boundary-molecule.cif');
    expect(structure.hasPeriodicShiftCycle).toBe(false);
    expect(structure.editErrors).not.toContain('Periodic polymeric connectivity is not supported for branch editing.');
  });

  it('preserves explicit single-bond types through P1 export', () => {
    const structure = parseCrystal(explicitBondCif('S'), 'single-bond.cif');
    expect(structure.editErrors).toEqual([]);
    expect(structure.bonds[0].type).toBe('S');
    const cif = writeP1Cif(structure);
    expect(cif).toContain('_geom_bond_type');
    expect(cif).toMatch(/C1_1 C2_2 S 1\.0000 \./);
  });

  it.each(['D', 'T', 'A', '.', '?'])('blocks editing for explicit unsupported bond type %s', (type) => {
    const structure = parseCrystal(explicitBondCif(type), 'unsupported-bond.cif');
    if (type === '.' || type === '?') expect(['.', '?']).toContain(structure.bonds[0].type);
    else expect(structure.bonds[0].type).toBe(type);
    expect(structure.editErrors).toContain('Non-single or unknown explicit bond types are not supported for editing.');
    expect(() => addHydrogensToSelected(structure, new Set([structure.atoms[0].id]))).toThrow('Non-single or unknown explicit bond types');
  });

  it('expands the documented atom limit without quadratic overlap scans', () => {
    const sites = Array.from({ length: 40 }, (_, index) => (
      `C${index + 1} C ${(index + 1) / 500} 0.001 0.001`
    )).join('\n');
    const operations = [];
    for (let x = 0; x < 5; x += 1) {
      for (let y = 0; y < 5; y += 1) {
        for (let z = 0; z < 5; z += 1) operations.push(`'x+${x}/5,y+${y}/5,z+${z}/5'`);
      }
    }
    const cif = `data_large
_cell_length_a 100
_cell_length_b 100
_cell_length_c 100
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_space_group_symop_operation_xyz
${operations.join('\n')}
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
${sites}
`;
    const started = performance.now();
    const structure = parseCrystal(cif, 'large.cif');
    const elapsed = performance.now() - started;
    expect(structure.atoms).toHaveLength(5_000);
    expect(elapsed).toBeLessThan(3_000);
  }, 10_000);

  it('accepts quoted-axis Hall symbols supported by the parser', () => {
    const cif = `data_hall_quote
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 120
_space_group_name_Hall 'P 3 2"'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.123457 0.234569 0.345679
`;
    expect(parseCrystal(cif, 'hall-quote.cif').atoms.length).toBeGreaterThan(1);
  });

  it('expands lowercase Hall tags case-insensitively', () => {
    const cif = `data_hall_lowercase
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 120
_space_group_name_hall 'P 3 2"'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.123457 0.234569 0.345679
`;
    expect(parseCrystal(cif, 'hall-lowercase.cif').atoms.length).toBeGreaterThan(1);
  });

  it('normalizes lowercase Hall tags in the selected block of a multi-block CIF', () => {
    const cif = `data_metadata
_space_group_name_hall 'P 1'

data_structure
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 120
_space_group_name_hall 'P 3 2"'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.123457 0.234569 0.345679
`;
    expect(parseCrystal(cif, 'multi-block.cif').atoms.length).toBeGreaterThan(1);
  });

  it('requires symmetry data before treating a non-P1 structure as identity', () => {
    const cif = `data_missing_symmetry
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_space_group_name_H-M_alt 'F m -3 m'
_space_group_IT_number 225
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.123457 0.234569 0.345679
`;
    expect(() => parseCrystal(cif, 'missing-symmetry.cif')).toThrow('Explicit symmetry operations or a Hall symbol');
  });

  it.each([
    ["_space_group_name_H-M_alt 'F m -3 m'\n_space_group_IT_number 1"],
    ["_space_group_name_H-M_alt 'P 1'\n_space_group_IT_number 225"],
  ])('rejects contradictory P1 metadata', (metadata) => {
    const cif = `data_conflicting_space_group
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
${metadata}
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.5 0.5 0.5
`;
    expect(() => parseCrystal(cif, 'conflicting-space-group.cif')).toThrow('Explicit symmetry operations or a Hall symbol');
  });

  it.each([
    ["loop_\n_space_group_name_H-M_alt\n'P 1'\n'F m -3 m'"],
    ["loop_\n_space_group_IT_number\n1\n225"],
  ])('rejects non-P1 values hidden later in metadata loops', (metadata) => {
    const cif = `data_loop_space_group
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
${metadata}
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.5 0.5 0.5
`;
    expect(() => parseCrystal(cif, 'loop-space-group.cif')).toThrow('Explicit symmetry operations or a Hall symbol');
  });

  it('allows explicit P1 metadata without a symmetry-operation loop', () => {
    const cif = `data_p1
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_space_group_name_H-M_alt 'P 1'
_space_group_IT_number 1
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.5 0.5 0.5
`;
    expect(parseCrystal(cif, 'p1.cif').atoms).toHaveLength(1);
  });

  it.each([
    ["_space_group_name_H-M_alt 'P 1'\n_space_group_IT_number ?"],
    ["_space_group_name_H-M_alt ?\n_space_group_IT_number 1"],
  ])('ignores unknown space-group markers next to definitive P1 metadata', (metadata) => {
    const cif = `data_p1_unknown
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
${metadata}
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
C1 C 0.5 0.5 0.5
`;
    expect(parseCrystal(cif, 'p1-unknown.cif').atoms).toHaveLength(1);
  });

  it('rejects Hall-symbol expansion before allocating beyond the atom limit', () => {
    const sites = Array.from({ length: 27 }, (_, index) => {
      const x = (0.011 + index * 0.037) % 1;
      const y = (0.123 + index * 0.071) % 1;
      const z = (0.257 + index * 0.109) % 1;
      return `C${index + 1} C ${x} ${y} ${z}`;
    }).join('\n');
    const cif = `data_hall_limit
_cell_length_a 100
_cell_length_b 100
_cell_length_c 100
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_space_group_name_Hall '-F 4 2 3'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
${sites}
`;
    expect(() => parseCrystal(cif, 'hall-limit.cif')).toThrow('Space-group expansion would exceed the 5000-atom limit.');
  });

  it('uses actual Hall multiplicities for special positions near the source-site threshold', () => {
    const sites = Array.from({ length: 27 }, (_, index) => `C${index + 1} C 0 0 0`).join('\n');
    const cif = `data_hall_special
_cell_length_a 100
_cell_length_b 100
_cell_length_c 100
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_space_group_name_Hall '-F 4 2 3'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
${sites}
`;
    expect(parseCrystal(cif, 'hall-special.cif').atoms.length).toBeLessThan(5_000);
  });

  it('rejects excessive explicit bond candidate comparisons before matching', () => {
    const sites = Array.from({ length: 1_001 }, (_, index) => (
      `C1 C ${(index + 1) / 1_002} 0.2 0.3`
    )).join('\n');
    const cif = `data_bond_limit
_cell_length_a 100
_cell_length_b 100
_cell_length_c 100
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_space_group_symop_operation_xyz
'x,y,z'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
${sites}
loop_
_geom_bond_atom_site_label_1
_geom_bond_atom_site_label_2
_geom_bond_type
_geom_bond_distance
_geom_bond_site_symmetry_2
C1 C1 S 1.0 .
`;
    expect(() => parseCrystal(cif, 'bond-limit.cif')).toThrow('too many atom comparisons');
  });

  it('does not export partial-occupancy structures as Z=1 derivatives', () => {
    const cif = `data_partial
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_space_group_symop_operation_xyz
'x,y,z'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_occupancy
C1 C 0.5 0.5 0.5 0.5
`;
    const structure = parseCrystal(cif, 'partial.cif');
    expect(structure.editErrors).toContain('Partial occupancy is not supported for editing.');
    expect(() => writeP1Cif(structure)).toThrow('requires occupancy 1');
  });
});
