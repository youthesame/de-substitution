import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { composition, parseCrystal } from '../src/crystal.js';
import { addHydrogensToSelected, deleteSelectedAtoms, selectBranch } from '../src/simple-editor.js';
import { validateP1Cif, writeP1Cif } from '../src/cif-writer.js';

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

function codStructure() {
  return parseCrystal(codText, 'COD_1505994.cif');
}

function firstMethylthioSelection(structure) {
  const sulfur = structure.atoms.find((atom) => atom.label === 'S1');
  const sulfurNeighbors = structure.adjacency.get(sulfur.id)
    .map((neighbor) => structure.atomMap.get(neighbor.id));
  const methylCarbon = sulfurNeighbors.find((atom) => atom.label === 'C12');
  const hydrogens = structure.adjacency.get(methylCarbon.id)
    .map((neighbor) => structure.atomMap.get(neighbor.id))
    .filter((atom) => atom.element === 'H');
  return new Set([sulfur.id, methylCarbon.id, ...hydrogens.map((atom) => atom.id)]);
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

  it('selects a complete substituent branch from two bonded atoms', () => {
    const structure = codStructure();
    const sulfur = structure.atoms.find((atom) => atom.label === 'S1');
    const coreCarbon = structure.adjacency.get(sulfur.id)
      .map((neighbor) => structure.atomMap.get(neighbor.id))
      .find((atom) => atom.label === 'C1');
    const branch = selectBranch(structure, sulfur.id, coreCarbon.id);
    expect(branch.size).toBe(5);
    expect(composition(structure.atoms.filter((atom) => branch.has(atom.id)))).toBe('C H3 S');
  });

  it('rejects Shift-click branch selection across a ring bond', () => {
    const structure = codStructure();
    const carbon1 = structure.atoms.find((atom) => atom.label === 'C1');
    const carbon2 = structure.adjacency.get(carbon1.id)
      .map((neighbor) => structure.atomMap.get(neighbor.id))
      .find((atom) => atom.label === 'C2');
    expect(() => selectBranch(structure, carbon1.id, carbon2.id)).toThrow('part of a ring');
  });

  it('deletes a multi-atom selection and automatically selects the cut site', () => {
    const structure = codStructure();
    const result = deleteSelectedAtoms(structure, firstMethylthioSelection(structure));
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

    const cif = writeP1Cif(capped.structure);
    expect(validateP1Cif(cif, 84)).toEqual({
      blockName: 'de_substitution_export',
      atomCount: 84,
    });
    expect(cif).toContain("_chemical_formula_sum 'C47 H34 S3'");
    expect(cif).not.toContain('_cod_database_code');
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
