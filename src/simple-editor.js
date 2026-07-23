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

function cloneDanglingMap(danglingByAtom) {
  return new Map([...danglingByAtom].map(([id, vectors]) => [
    id,
    vectors.map((vector) => [...vector]),
  ]));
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

const FALLBACK_DIRECTIONS = [];
for (let x = -1; x <= 1; x += 1) {
  for (let y = -1; y <= 1; y += 1) {
    for (let z = -1; z <= 1; z += 1) {
      if (x || y || z) FALLBACK_DIRECTIONS.push(normalized([x, y, z]));
    }
  }
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function fallbackDirection(structure, atomId) {
  const neighborDirections = (structure.adjacency.get(atomId) ?? [])
    .map((neighbor) => normalized(vectorBetween(structure, atomId, neighbor.id)));
  if (!neighborDirections.length) return FALLBACK_DIRECTIONS[0];

  let best = null;
  for (const candidate of FALLBACK_DIRECTIONS) {
    const closestAlignment = Math.max(...neighborDirections.map((direction) => dot(candidate, direction)));
    if (!best || closestAlignment < best.score) best = { direction: candidate, score: closestAlignment };
  }
  return best.direction;
}

export function selectBranch(structure, branchAtomId, boundaryAtomId) {
  if (branchAtomId === boundaryAtomId) throw new Error('Choose two different bonded atoms.');
  const matchingBonds = structure.bonds.filter((bond) => (
    (bond.a === branchAtomId && bond.b === boundaryAtomId)
    || (bond.a === boundaryAtomId && bond.b === branchAtomId)
  ));
  if (matchingBonds.length !== 1) {
    throw new Error('Shift-click an atom directly bonded to the previous atom.');
  }

  const cutBond = matchingBonds[0];
  const branch = new Set([branchAtomId]);
  const queue = [branchAtomId];
  while (queue.length) {
    const current = queue.shift();
    for (const neighbor of structure.adjacency.get(current) ?? []) {
      if (neighbor.bond.id === cutBond.id || branch.has(neighbor.id)) continue;
      branch.add(neighbor.id);
      queue.push(neighbor.id);
    }
  }
  if (branch.has(boundaryAtomId)) {
    throw new Error('This bond is part of a ring. Select those atoms individually.');
  }
  return branch;
}

export function deleteSelectedAtoms(structure, selectedIds, danglingByAtom = new Map()) {
  if (structure.editErrors.length) throw new Error(structure.editErrors.join(' '));
  const selected = new Set([...selectedIds].filter((id) => structure.atomMap.has(id)));
  if (!selected.size) throw new Error('Select at least one atom to delete.');
  if (selected.size >= structure.atoms.length) throw new Error('The whole structure cannot be deleted.');

  const nextDangling = cloneDanglingMap(danglingByAtom);
  const retainedBoundaryIds = new Set();

  for (const bond of structure.bonds) {
    const aDeleted = selected.has(bond.a);
    const bDeleted = selected.has(bond.b);
    if (aDeleted === bDeleted) continue;
    const retainedId = aDeleted ? bond.b : bond.a;
    const deletedId = aDeleted ? bond.a : bond.b;
    const direction = normalized(vectorBetween(structure, retainedId, deletedId));
    const vectors = nextDangling.get(retainedId) ?? [];
    vectors.push(direction);
    nextDangling.set(retainedId, vectors);
    retainedBoundaryIds.add(retainedId);
  }

  for (const id of selected) nextDangling.delete(id);

  const next = cloneStructure(structure);
  next.atoms = next.atoms.filter((atom) => !selected.has(atom.id));
  next.bonds = next.bonds.filter((bond) => !selected.has(bond.a) && !selected.has(bond.b));

  return {
    structure: rebuildDerived(next),
    danglingByAtom: nextDangling,
    retainedBoundaryIds,
    deletedCount: selected.size,
  };
}

export function addHydrogensToSelected(
  structure,
  selectedIds,
  danglingByAtom = new Map(),
  firstHydrogenNumber = 1,
) {
  if (structure.editErrors.length) throw new Error(structure.editErrors.join(' '));
  const selectedAtoms = [...selectedIds]
    .map((id) => structure.atomMap.get(id))
    .filter(Boolean);
  if (!selectedAtoms.length) throw new Error('Select at least one atom to receive hydrogen.');

  for (const atom of selectedAtoms) {
    if (!CAP_DISTANCES[atom.element]) {
      throw new Error(`Hydrogen addition is not supported on ${atom.label} (${atom.element}).`);
    }
    const degree = structure.adjacency.get(atom.id)?.length ?? 0;
    const additionCount = danglingByAtom.get(atom.id)?.length || 1;
    if (degree + additionCount > MAX_DEGREES[atom.element]) {
      throw new Error(`${atom.label} cannot accept ${additionCount} additional hydrogen atom${additionCount === 1 ? '' : 's'}.`);
    }
  }

  const next = cloneStructure(structure);
  const nextDangling = cloneDanglingMap(danglingByAtom);
  let hydrogenNumber = firstHydrogenNumber;
  let addedCount = 0;

  for (const selectedAtom of selectedAtoms) {
    const recordedDirections = nextDangling.get(selectedAtom.id) ?? [];
    const directions = recordedDirections.length
      ? recordedDirections.map((direction) => [...direction])
      : [fallbackDirection(next, selectedAtom.id)];
    nextDangling.delete(selectedAtom.id);

    for (const direction of directions) {
      const retainedAtom = next.atomMap.get(selectedAtom.id);
      const capDistance = CAP_DISTANCES[selectedAtom.element];
      const hydrogenCart = addVectors(retainedAtom.displayCart, scaleVector(direction, capDistance));
      const hydrogen = {
        id: `hcap${hydrogenNumber}`,
        label: `Hcap${String(hydrogenNumber).padStart(3, '0')}`,
        element: 'H',
        occupancy: 1,
        frac: wrapFractional(cartesianToFractional(hydrogenCart, next.cell)),
        generated: true,
      };
      hydrogenNumber += 1;
      addedCount += 1;
      next.atoms.push(hydrogen);

      const nearest = nearestImage(retainedAtom, hydrogen, next.cell, capDistance);
      next.bonds.push(canonicalHydrogenBond(retainedAtom, hydrogen, nearest.shift, nearest.distance));
      rebuildDerived(next);
    }
  }

  return {
    structure: next,
    danglingByAtom: nextDangling,
    addedCount,
    nextHydrogenNumber: hydrogenNumber,
  };
}

export function cloneDanglingDirections(danglingByAtom) {
  return cloneDanglingMap(danglingByAtom);
}
