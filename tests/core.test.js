import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { composition, parseCrystal } from '../src/crystal.js';
import { applyFragmentRemoval, previewFragmentRemoval } from '../src/fragment-editor.js';
import { validateP1Cif, writeP1Cif } from '../src/cif-writer.js';

const codText = readFileSync(new URL('../public/samples/COD_1505994.cif', import.meta.url), 'utf8');

function codStructure() {
  return parseCrystal(codText, 'COD_1505994.cif');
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

  it('removes one methylthio branch and caps C1 with hydrogen', () => {
    const structure = codStructure();
    const sulfur = structure.atoms.find((atom) => atom.label === 'S1');
    const carbonNeighbor = structure.adjacency.get(sulfur.id)
      .map((neighbor) => structure.atomMap.get(neighbor.id))
      .find((atom) => atom.label === 'C1');

    const preview = previewFragmentRemoval(structure, sulfur.id, carbonNeighbor.id);
    expect(preview.removedIds.size).toBe(5);

    const edited = applyFragmentRemoval(structure, preview, 1);
    expect(edited.atoms).toHaveLength(84);
    expect(edited.bonds).toHaveLength(92);
    expect(composition(edited)).toBe('C47 H34 S3');
    expect(edited.components.map((component) => component.length)).toEqual([44, 40]);

    const hydrogen = edited.atoms.find((atom) => atom.id === 'hcap1');
    const capBond = edited.bonds.find((bond) => bond.a === hydrogen.id || bond.b === hydrogen.id);
    expect(capBond.distance).toBeCloseTo(1.09, 6);
  });

  it('writes a validated P1 CIF without the COD database identity', () => {
    const structure = codStructure();
    const sulfur = structure.atoms.find((atom) => atom.label === 'S1');
    const carbonNeighbor = structure.adjacency.get(sulfur.id)
      .map((neighbor) => structure.atomMap.get(neighbor.id))
      .find((atom) => atom.label === 'C1');
    const edited = applyFragmentRemoval(
      structure,
      previewFragmentRemoval(structure, sulfur.id, carbonNeighbor.id),
      1,
    );

    const cif = writeP1Cif(edited);
    expect(validateP1Cif(cif, 84)).toEqual({
      blockName: 'de_substitution_export',
      atomCount: 84,
    });
    expect(cif).toContain("_space_group_name_H-M_alt 'P 1'");
    expect(cif).toContain("_chemical_formula_sum 'C47 H34 S3'");
    expect(cif).not.toContain('_cod_database_code');
    expect(cif).not.toContain('data_1505994');
  });
});

describe('generic CIF input', () => {
  it('reads a simple P1 CIF and infers missing bonds', () => {
    const cif = `data_methane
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
    const structure = parseCrystal(cif, 'methane.cif');
    expect(structure.atoms).toHaveLength(5);
    expect(structure.bonds).toHaveLength(4);
    expect(structure.warnings).toContain('4 bonds were inferred from covalent radii.');
    expect(composition(structure)).toBe('C H4');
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

  it('uses an explicit identity symmetry code instead of an arbitrary equidistant image', () => {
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
