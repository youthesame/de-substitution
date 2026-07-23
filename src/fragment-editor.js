import {
  addVectors,
  cartesianToFractional,
  cloneStructure,
  nearestImage,
  normalized,
  rebuildDerived,
  scaleVector,
  vectorBetween,
  wrapFractional,
} from './crystal.js';

const CAP_DISTANCES = {
  C: 1.09,
  N: 1.01,
  O: 0.96,
  S: 1.34,
};

const MAX_DEGREES = {
  C: 4,
  N: 3,
  O: 2,
  S: 2,
};

const SINGLE_BOND_RANGES = {
  'C-C': [1.34, 1.78],
  'C-N': [1.25, 1.70],
  'C-O': [1.20, 1.65],
  'C-S': [1.55, 2.05],
  'C-F': [1.20, 1.55],
  'C-Cl': [1.55, 1.95],
  'Br-C': [1.70, 2.15],
  'C-I': [1.90, 2.35],
  'N-N': [1.30, 1.65],
  'N-O': [1.25, 1.60],
  'N-S': [1.45, 1.90],
  'O-S': [1.35, 1.85],
  'S-S': [1.85, 2.25],
};

function pairKey(a, b) {
  return [a, b].sort().join('-');
}

function findBond(structure, firstId, secondId, bondId = null) {
  return structure.bonds.find((bond) => (
    (!bondId || bond.id === bondId)
    && ((bond.a === firstId && bond.b === secondId)
      || (bond.a === secondId && bond.b === firstId))
  ));
}

function branchAfterCut(structure, seedId, retainedId, cutBond) {
  const selected = new Set([seedId]);
  const queue = [seedId];

  while (queue.length) {
    const current = queue.shift();
    for (const neighbor of structure.adjacency.get(current) ?? []) {
      if (neighbor.bond.id === cutBond.id) continue;
      if (!selected.has(neighbor.id)) {
        selected.add(neighbor.id);
        queue.push(neighbor.id);
      }
    }
  }

  if (selected.has(retainedId)) {
    throw new Error('The selected bond is part of a ring and cannot be used to detach a branch.');
  }
  return selected;
}

function validateBoundaryBond(structure, cutBond, retainedAtom) {
  if (!CAP_DISTANCES[retainedAtom.element]) {
    throw new Error(`Hydrogen capping is not supported on ${retainedAtom.element}.`);
  }

  const degree = structure.adjacency.get(retainedAtom.id)?.length ?? 0;
  if (degree > MAX_DEGREES[retainedAtom.element]) {
    throw new Error(`The retained ${retainedAtom.element} atom has an unsupported coordination number.`);
  }

  const range = SINGLE_BOND_RANGES[pairKey(
    structure.atomMap.get(cutBond.a).element,
    structure.atomMap.get(cutBond.b).element,
  )];
  if (!range || cutBond.distance < range[0] || cutBond.distance > range[1]) {
    throw new Error(`The ${cutBond.distance.toFixed(3)} Å boundary bond is not within the supported single-bond range.`);
  }
}

function capClashes(structure, capAtom, removedIds, retainedId) {
  const warnings = [];
  for (const atom of structure.atoms) {
    if (removedIds.has(atom.id) || atom.id === retainedId) continue;
    const distance = nearestImage(atom, capAtom, structure.cell).distance;
    if (distance < 0.65) {
      throw new Error(`The proposed hydrogen is only ${distance.toFixed(2)} Å from ${atom.label}.`);
    }
    if (distance < 0.90) warnings.push(`The proposed hydrogen is close to ${atom.label} (${distance.toFixed(2)} Å).`);
  }
  return warnings;
}

export function previewFragmentRemoval(structure, seedId, retainedId, cutBondId = null) {
  if (structure.editErrors.length) throw new Error(structure.editErrors.join(' '));
  if (seedId === retainedId) throw new Error('Choose two different atoms.');

  const seedAtom = structure.atomMap.get(seedId);
  const retainedAtom = structure.atomMap.get(retainedId);
  if (!seedAtom || !retainedAtom) throw new Error('The selected atoms are no longer available.');
  if (seedAtom.generated || retainedAtom.generated) throw new Error('Generated hydrogen atoms cannot be edited in this version.');

  const cutBond = findBond(structure, seedId, retainedId, cutBondId);
  if (!cutBond) throw new Error('The selected atoms are not directly bonded.');
  validateBoundaryBond(structure, cutBond, retainedAtom);

  const removedIds = branchAfterCut(structure, seedId, retainedId, cutBond);
  const component = structure.components.find((ids) => ids.includes(seedId)) ?? [];
  if (removedIds.size >= component.length) throw new Error('The entire connected component cannot be removed.');

  const boundary = structure.bonds.filter((bond) => (
    removedIds.has(bond.a) !== removedIds.has(bond.b)
  ));
  if (boundary.length !== 1 || boundary[0].id !== cutBond.id) {
    throw new Error('The selected fragment must be attached through exactly one boundary bond.');
  }

  const direction = normalized(vectorBetween(structure, retainedId, seedId));
  const capCart = addVectors(retainedAtom.displayCart, scaleVector(direction, CAP_DISTANCES[retainedAtom.element]));
  const capFracUnwrapped = cartesianToFractional(capCart, structure.cell);
  const capAtom = {
    id: '__preview_h__',
    label: 'Hcap',
    element: 'H',
    occupancy: 1,
    frac: wrapFractional(capFracUnwrapped),
    cart: capCart,
    displayCart: capCart,
    generated: true,
  };

  const warnings = capClashes(structure, capAtom, removedIds, retainedId);
  if (cutBond.source === 'inferred') {
    warnings.unshift('The boundary bond was inferred from distance and should be checked visually.');
  }
  warnings.push('The hydrogen position is geometric and has not been optimized.');

  return {
    seedId,
    retainedId,
    removedIds,
    cutBondId: cutBond.id,
    capAtom,
    capDistance: CAP_DISTANCES[retainedAtom.element],
    warnings,
  };
}

function canonicalHydrogenBond(retainedAtom, hydrogenAtom, shift, distance) {
  if (retainedAtom.id < hydrogenAtom.id) {
    return {
      id: `${retainedAtom.id}|${hydrogenAtom.id}|${shift.join(',')}`,
      a: retainedAtom.id,
      b: hydrogenAtom.id,
      shift,
      distance,
      source: 'generated',
    };
  }
  const reverseShift = shift.map((value) => -value);
  return {
    id: `${hydrogenAtom.id}|${retainedAtom.id}|${reverseShift.join(',')}`,
    a: hydrogenAtom.id,
    b: retainedAtom.id,
    shift: reverseShift,
    distance,
    source: 'generated',
  };
}

export function applyFragmentRemoval(structure, preview, transactionNumber) {
  const next = cloneStructure(structure);
  const retainedAtom = next.atomMap.get(preview.retainedId);
  if (!retainedAtom) throw new Error('The retained atom no longer exists.');

  next.atoms = next.atoms.filter((atom) => !preview.removedIds.has(atom.id));
  next.bonds = next.bonds.filter((bond) => (
    !preview.removedIds.has(bond.a) && !preview.removedIds.has(bond.b)
  ));

  const hydrogen = {
    ...preview.capAtom,
    id: `hcap${transactionNumber}`,
    label: `Hcap${String(transactionNumber).padStart(3, '0')}`,
    frac: [...preview.capAtom.frac],
  };
  delete hydrogen.displayCart;
  next.atoms.push(hydrogen);

  const nearest = nearestImage(retainedAtom, hydrogen, next.cell, preview.capDistance);
  next.bonds.push(canonicalHydrogenBond(
    retainedAtom,
    hydrogen,
    nearest.shift,
    nearest.distance,
  ));

  return rebuildDerived(next);
}
