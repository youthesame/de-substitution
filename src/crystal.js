import { parseCif, parseCifStructures } from '@ccp-nc/crystcif-parse';

const SUPPORTED_ELEMENTS = new Set(['H', 'C', 'N', 'O', 'S', 'F', 'Cl', 'Br', 'I']);
const MAX_SOURCE_ATOMS = 2_000;
const MAX_SYMMETRY_OPERATIONS = 192;
const MAX_EXPANDED_ATOMS = 5_000;
const MAX_BOND_ROWS = 10_000;
const MAX_BOND_CANDIDATE_COMPARISONS = 1_000_000;
const MAX_HALL_PREFLIGHT_ATOMS = 1_000;
const MAX_INFERENCE_ATOMS = 1_200;

const COVALENT_RADII = {
  H: 0.31,
  C: 0.76,
  N: 0.71,
  O: 0.66,
  F: 0.57,
  S: 1.05,
  Cl: 1.02,
  Br: 1.20,
  I: 1.39,
};

function cleanNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new Error(`Missing or invalid ${label}.`);
  }
  return number;
}

function itemValues(item) {
  if (!item) return null;
  const values = item.type === 'loop' ? item.value : [item.value];
  return values.map((value) => value.get_value());
}

function blockByLowercaseTag(block) {
  return Object.fromEntries(Object.entries(block).map(([key, value]) => [key.toLowerCase(), value]));
}

function firstValue(block, ...tags) {
  for (const tag of tags) {
    const values = itemValues(block[tag.toLowerCase()]);
    if (values?.[0] !== undefined) return values[0];
  }
  return undefined;
}

function loopValues(block, ...tags) {
  for (const tag of tags) {
    const values = itemValues(block[tag.toLowerCase()]);
    if (values) return values;
  }
  return null;
}

function normalizeElement(value, label) {
  const explicit = value !== undefined && value !== null && String(value).trim() !== '';
  const raw = String(explicit ? value : label ?? '').replace(/[^A-Za-z]/g, '');
  if (!raw) throw new Error(`Could not determine the element for atom ${label ?? '?'}.`);
  const candidate = raw.length > 1
    ? `${raw[0].toUpperCase()}${raw[1].toLowerCase()}`
    : raw[0].toUpperCase();
  if (explicit) return candidate;
  if (SUPPORTED_ELEMENTS.has(candidate)) return candidate;
  return raw[0].toUpperCase();
}

function mod1(value) {
  const result = value % 1;
  return result < 0 ? result + 1 : result;
}

export function wrapFractional(frac) {
  return frac.map(mod1);
}

function addVec(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function subVec(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scaleVec(a, scale) {
  return [a[0] * scale, a[1] * scale, a[2] * scale];
}

function norm(vector) {
  return Math.hypot(vector[0], vector[1], vector[2]);
}

function parseFraction(text) {
  if (!text || text === '+') return 1;
  if (text === '-') return -1;
  const cleaned = text.replaceAll('*', '');
  if (cleaned.includes('/')) {
    const [numerator, denominator] = cleaned.split('/').map(Number);
    return numerator / denominator;
  }
  return Number(cleaned);
}

function parseLinearExpression(expression) {
  const compact = expression.replaceAll(' ', '');
  const terms = compact.match(/[+-]?[^+-]+/g) ?? [];
  const coefficients = [0, 0, 0];
  let translation = 0;

  for (const term of terms) {
    const variableIndex = ['x', 'y', 'z'].findIndex((variable) => term.includes(variable));
    if (variableIndex >= 0) {
      const coefficientText = term.replace(/[xyz]/, '').replace(/\/$/, '');
      coefficients[variableIndex] += parseFraction(coefficientText);
    } else {
      translation += parseFraction(term);
    }
  }

  if ([...coefficients, translation].some((value) => !Number.isFinite(value))) {
    throw new Error(`Unsupported symmetry expression: ${expression}`);
  }

  return { coefficients, translation };
}

function parseSymmetryOperation(operation) {
  const expressions = String(operation).split(',');
  if (expressions.length !== 3) throw new Error(`Invalid symmetry operation: ${operation}`);
  const rows = expressions.map(parseLinearExpression);
  return {
    text: String(operation),
    rotation: rows.map((row) => row.coefficients),
    translation: rows.map((row) => row.translation),
  };
}

function applySymmetry(operation, frac) {
  return operation.rotation.map((row, index) => (
    row[0] * frac[0]
    + row[1] * frac[1]
    + row[2] * frac[2]
    + operation.translation[index]
  ));
}

function validateCellParameters({ a, b, c, alpha, beta, gamma }) {
  if ([a, b, c].some((length) => length <= 0)) {
    throw new Error('The unit cell must have positive lengths.');
  }
  if ([alpha, beta, gamma].some((angle) => angle <= 0 || angle >= 180)) {
    throw new Error('Unit-cell angles must be between 0 and 180 degrees.');
  }

  const toRadians = Math.PI / 180;
  const ca = Math.cos(alpha * toRadians);
  const cb = Math.cos(beta * toRadians);
  const cg = Math.cos(gamma * toRadians);
  const volumeFactor = 1 + 2 * ca * cb * cg - ca * ca - cb * cb - cg * cg;
  if (!(volumeFactor > 0)) throw new Error('The unit cell must have a positive volume.');
}

function cellMatrix({ a, b, c, alpha, beta, gamma }) {
  const toRadians = Math.PI / 180;
  const ca = Math.cos(alpha * toRadians);
  const cb = Math.cos(beta * toRadians);
  const cg = Math.cos(gamma * toRadians);
  const sg = Math.sin(gamma * toRadians);

  const aVector = [a, 0, 0];
  const bVector = [b * cg, b * sg, 0];
  const cx = c * cb;
  const cy = c * (ca - cb * cg) / sg;
  const cz = Math.sqrt(Math.max(0, c * c - cx * cx - cy * cy));
  return [aVector, bVector, [cx, cy, cz]];
}

function invertMatrix(matrix) {
  if (matrix.flat().some((value) => !Number.isFinite(value))) {
    throw new Error('The unit-cell matrix is non-finite.');
  }
  const [[a, b, c], [d, e, f], [g, h, i]] = matrix;
  const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) {
    throw new Error('The unit cell is singular.');
  }
  return [
    [(e * i - f * h) / determinant, (c * h - b * i) / determinant, (b * f - c * e) / determinant],
    [(f * g - d * i) / determinant, (a * i - c * g) / determinant, (c * d - a * f) / determinant],
    [(d * h - e * g) / determinant, (b * g - a * h) / determinant, (a * e - b * d) / determinant],
  ];
}

export function fractionalToCartesian(frac, cell) {
  const [a, b, c] = cell.matrix;
  return [
    frac[0] * a[0] + frac[1] * b[0] + frac[2] * c[0],
    frac[0] * a[1] + frac[1] * b[1] + frac[2] * c[1],
    frac[0] * a[2] + frac[1] * b[2] + frac[2] * c[2],
  ];
}

export function cartesianToFractional(cart, cell) {
  const inverse = cell.inverse;
  return [
    cart[0] * inverse[0][0] + cart[1] * inverse[0][1] + cart[2] * inverse[0][2],
    cart[0] * inverse[1][0] + cart[1] * inverse[1][1] + cart[2] * inverse[1][2],
    cart[0] * inverse[2][0] + cart[1] * inverse[2][1] + cart[2] * inverse[2][2],
  ];
}

function periodicCartesianDistance(fracA, fracB, shift, cell) {
  return norm(fractionalToCartesian([
    fracB[0] + shift[0] - fracA[0],
    fracB[1] + shift[1] - fracA[1],
    fracB[2] + shift[2] - fracA[2],
  ], cell));
}

export function nearestImage(atomA, atomB, cell, targetDistance = null) {
  let best = null;
  for (let x = -1; x <= 1; x += 1) {
    for (let y = -1; y <= 1; y += 1) {
      for (let z = -1; z <= 1; z += 1) {
        const shift = [x, y, z];
        const distance = periodicCartesianDistance(atomA.frac, atomB.frac, shift, cell);
        const score = targetDistance === null ? distance : Math.abs(distance - targetDistance);
        if (!best || score < best.score - 1e-9 || (Math.abs(score - best.score) < 1e-9 && distance < best.distance)) {
          best = { shift, distance, score };
        }
      }
    }
  }
  return best;
}

function canonicalBond(atomA, atomB, shiftFromAToB, source, distance, type = null) {
  if (atomA.id === atomB.id) {
    const reverse = scaleVec(shiftFromAToB, -1);
    const shift = shiftFromAToB.join(',') <= reverse.join(',') ? shiftFromAToB : reverse;
    return { a: atomA.id, b: atomB.id, shift, source, distance, type };
  }
  if (atomA.id < atomB.id) {
    return { a: atomA.id, b: atomB.id, shift: shiftFromAToB, source, distance, type };
  }
  return {
    a: atomB.id,
    b: atomA.id,
    shift: scaleVec(shiftFromAToB, -1),
    source,
    distance,
    type,
  };
}

function bondKey(bond) {
  return `${bond.a}|${bond.b}|${bond.shift.join(',')}`;
}

function addBond(bondMap, bond) {
  const key = bondKey(bond);
  const existing = bondMap.get(key);
  if (!existing || (existing.source === 'inferred' && bond.source === 'explicit')) {
    bondMap.set(key, { ...bond, id: key });
  }
}

function extractAtomSites(block) {
  const labels = loopValues(block, '_atom_site_label');
  const elements = loopValues(block, '_atom_site_type_symbol');
  const fractX = loopValues(block, '_atom_site_fract_x');
  const fractY = loopValues(block, '_atom_site_fract_y');
  const fractZ = loopValues(block, '_atom_site_fract_z');
  const cartX = loopValues(block, '_atom_site_cartn_x');
  const cartY = loopValues(block, '_atom_site_cartn_y');
  const cartZ = loopValues(block, '_atom_site_cartn_z');
  const occupancies = loopValues(block, '_atom_site_occupancy');

  if (!labels) throw new Error('No _atom_site_label loop was found.');
  if (labels.length > MAX_SOURCE_ATOMS) {
    throw new Error(`The CIF has ${labels.length} atom sites; the limit is ${MAX_SOURCE_ATOMS}.`);
  }
  if ((!fractX || !fractY || !fractZ) && (!cartX || !cartY || !cartZ)) {
    throw new Error('No complete atom-site coordinate loop was found.');
  }

  return labels.map((label, index) => {
    const frac = fractX ? [Number(fractX[index]), Number(fractY[index]), Number(fractZ[index])] : null;
    const cart = cartX ? [Number(cartX[index]), Number(cartY[index]), Number(cartZ[index])] : null;
    const occupancy = occupancies?.[index] === undefined ? 1 : Number(occupancies[index]);
    const coordinates = frac ?? cart;
    if (coordinates.some((value) => !Number.isFinite(value))) {
      throw new Error(`Atom ${label} has a missing or non-finite coordinate.`);
    }
    if (!Number.isFinite(occupancy)) {
      throw new Error(`Atom ${label} has an invalid occupancy.`);
    }
    return {
      label: String(label),
      element: normalizeElement(elements?.[index], label),
      occupancy,
      frac,
      cart,
      sourceSiteIndex: index,
    };
  });
}

function buildExpandedAtomsFromOperations(sites, operations, cell, warnings) {
  const atoms = [];
  const tolerance = 1e-3;
  const buckets = new Map();

  function bucketKey(cart) {
    return cart.map((value) => Math.floor(value / tolerance)).join(',');
  }

  function nearbyAtomIndexes(frac) {
    const cart = fractionalToCartesian(frac, cell);
    const base = cart.map((value) => Math.floor(value / tolerance));
    const indexes = new Set();
    for (let x = -1; x <= 1; x += 1) {
      for (let y = -1; y <= 1; y += 1) {
        for (let z = -1; z <= 1; z += 1) {
          const key = [base[0] + x, base[1] + y, base[2] + z].join(',');
          for (const index of buckets.get(key) ?? []) indexes.add(index);
        }
      }
    }
    return [...indexes].sort((a, b) => a - b);
  }

  function registerAtom(atom, index) {
    for (let x = -1; x <= 1; x += 1) {
      for (let y = -1; y <= 1; y += 1) {
        for (let z = -1; z <= 1; z += 1) {
          const cart = fractionalToCartesian(addVec(atom.frac, [x, y, z]), cell);
          const key = bucketKey(cart);
          const entries = buckets.get(key) ?? [];
          entries.push(index);
          buckets.set(key, entries);
        }
      }
    }
  }

  for (const site of sites) {
    const sourceFrac = site.frac ?? cartesianToFractional(site.cart, cell);
    operations.forEach((operation, operationIndex) => {
      const frac = wrapFractional(applySymmetry(operation, sourceFrac));
      const candidate = { frac };
      const nearbyAtoms = nearbyAtomIndexes(frac).map((index) => atoms[index]);
      const duplicate = nearbyAtoms.find((atom) => atom.label === site.label
        && nearestImage(atom, candidate, cell).distance < tolerance);
      if (duplicate) return;

      const overlap = nearbyAtoms.find((atom) => atom.label !== site.label
        && nearestImage(atom, candidate, cell).distance < tolerance);
      if (overlap) warnings.push(`Atom sites ${overlap.label} and ${site.label} overlap after symmetry expansion.`);

      const atom = {
        id: `a${atoms.length}`,
        label: site.label,
        element: site.element,
        occupancy: site.occupancy,
        frac,
        cart: fractionalToCartesian(frac, cell),
        sourceSiteIndex: site.sourceSiteIndex,
        symmetryOperationIndex: operationIndex + 1,
        generated: false,
      };
      atoms.push(atom);
      registerAtom(atom, atoms.length - 1);
    });
  }

  return atoms;
}

function atomsFromSites(sites, cell) {
  return sites.map((site, index) => {
    const frac = wrapFractional(site.frac ?? cartesianToFractional(site.cart, cell));
    return {
      id: `a${index}`,
      label: site.label,
      element: site.element,
      occupancy: site.occupancy,
      frac,
      cart: fractionalToCartesian(frac, cell),
      sourceSiteIndex: site.sourceSiteIndex,
      symmetryOperationIndex: null,
      generated: false,
    };
  });
}

function hallExpandedAtomCount(hallSymbol, cell, sites) {
  if (!/^[A-Za-z0-9_+*/() ."-]+$/.test(hallSymbol)) throw new Error('Invalid Hall symbol.');
  const rows = sites.map((site, index) => {
    const frac = site.frac ?? cartesianToFractional(site.cart, cell);
    return `S${index + 1} ${site.element} ${frac.join(' ')}`;
  }).join('\n');
  const cif = `data_multiplicity
_cell_length_a ${cell.a}
_cell_length_b ${cell.b}
_cell_length_c ${cell.c}
_cell_angle_alpha ${cell.alpha}
_cell_angle_beta ${cell.beta}
_cell_angle_gamma ${cell.gamma}
_space_group_name_Hall '${hallSymbol}'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
${rows}
`;
  const parsed = Object.values(parseCifStructures(cif))[0];
  if (!parsed) throw new Error('The CIF parser did not return a structure.');
  return parsed.length();
}

function buildExpandedAtomsWithLibrary(cifText, blockName, sites, cell, warnings, hallSymbol) {
  if (!hallSymbol) return atomsFromSites(sites, cell);

  const generalMultiplicity = hallExpandedAtomCount(hallSymbol, cell, [{
    element: 'C',
    frac: [0.123457, 0.234569, 0.345679],
  }]);
  const batchSize = Math.max(1, Math.floor(MAX_HALL_PREFLIGHT_ATOMS / generalMultiplicity));
  let expandedAtomCount = 0;
  for (let start = 0; start < sites.length; start += batchSize) {
    expandedAtomCount += hallExpandedAtomCount(hallSymbol, cell, sites.slice(start, start + batchSize));
    if (expandedAtomCount > MAX_EXPANDED_ATOMS) {
      throw new Error(`Space-group expansion would exceed the ${MAX_EXPANDED_ATOMS}-atom limit.`);
    }
  }

  const normalizedCifText = cifText
    .replace(/^(\s*)_space_group_name_hall\b/gim, '$1_space_group_name_Hall')
    .replace(/^(\s*)_symmetry_space_group_name_hall\b/gim, '$1_symmetry_space_group_name_Hall');
  const structures = parseCifStructures(normalizedCifText);
  const parsed = structures[blockName] ?? Object.values(structures)[0];
  if (!parsed) throw new Error('The CIF parser did not return a structure.');

  const labels = parsed.get_array('labels').map(String);
  const elements = parsed.get_chemical_symbols();
  const fractional = parsed.get_scaled_positions().map(wrapFractional);
  const occupancyByLabel = new Map(sites.map((site) => [site.label, site.occupancy]));
  const siteIndexByLabel = new Map(sites.map((site) => [site.label, site.sourceSiteIndex]));
  warnings.push('Symmetry operations were inferred from the space-group metadata.');

  return fractional.map((frac, index) => ({
    id: `a${index}`,
    label: labels[index],
    element: normalizeElement(elements[index], labels[index]),
    occupancy: occupancyByLabel.get(labels[index]) ?? 1,
    frac,
    cart: fractionalToCartesian(frac, cell),
    sourceSiteIndex: siteIndexByLabel.get(labels[index]) ?? -1,
    symmetryOperationIndex: null,
    generated: false,
  }));
}

function explicitBondRows(block) {
  const label1 = loopValues(block, '_geom_bond_atom_site_label_1');
  const label2 = loopValues(block, '_geom_bond_atom_site_label_2');
  const types = loopValues(block, '_geom_bond_type');
  const distances = loopValues(block, '_geom_bond_distance');
  const symmetry2 = loopValues(block, '_geom_bond_site_symmetry_2');
  if (!label1 || !label2) return [];
  return label1.map((value, index) => ({
    label1: String(value),
    label2: String(label2[index]),
    type: types ? String(types[index] ?? '?').trim().toUpperCase() : null,
    distance: Number(distances?.[index]),
    symmetry2: symmetry2?.[index] === undefined ? null : String(symmetry2[index]),
  }));
}

const IDENTITY_OPERATION = {
  rotation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  translation: [0, 0, 0],
};

function parseBondSymmetryCode(code, operations) {
  if (!code || code === '.' || code === '?') {
    return { operation: IDENTITY_OPERATION, latticeShift: [0, 0, 0] };
  }
  const match = String(code).match(/^(\d+)(?:_([0-9])([0-9])([0-9]))?$/);
  if (!match) return null;
  const operation = operations?.[Number(match[1]) - 1];
  if (!operation) return null;
  return {
    operation,
    latticeShift: match[2]
      ? [Number(match[2]) - 5, Number(match[3]) - 5, Number(match[4]) - 5]
      : [0, 0, 0],
  };
}

function siteFractional(site, cell) {
  return site.frac ?? cartesianToFractional(site.cart, cell);
}

function latticePart(raw, wrapped) {
  return raw.map((value, index) => Math.round(value - wrapped[index]));
}

function exactBondForAtom(atomA, row, atomsB, sitesByLabel, operations, cell) {
  if (!operations?.length || !atomA.symmetryOperationIndex) return null;
  const siteA = sitesByLabel.get(row.label1);
  const siteB = sitesByLabel.get(row.label2);
  const outerOperation = operations[atomA.symmetryOperationIndex - 1];
  const symmetry = parseBondSymmetryCode(row.symmetry2, operations);
  if (!siteA || !siteB || !outerOperation || !symmetry) return null;

  const rawA = applySymmetry(outerOperation, siteFractional(siteA, cell));
  const wrappedA = wrapFractional(rawA);
  const innerB = addVec(applySymmetry(symmetry.operation, siteFractional(siteB, cell)), symmetry.latticeShift);
  const rawB = applySymmetry(outerOperation, innerB);
  const wrappedB = wrapFractional(rawB);
  const baseShift = subVec(latticePart(rawB, wrappedB), latticePart(rawA, wrappedA));

  let best = null;
  for (const atomB of atomsB) {
    const match = nearestImage({ frac: wrappedB }, atomB, cell);
    if (!best || match.distance < best.match.distance) best = { atomB, match };
  }
  if (!best || best.match.distance > 1e-3) return null;

  const shift = addVec(baseShift, best.match.shift);
  const distance = periodicCartesianDistance(atomA.frac, best.atomB.frac, shift, cell);
  return { atomB: best.atomB, shift, distance, score: Number.isFinite(row.distance) ? Math.abs(distance - row.distance) : 0 };
}

function buildBonds(atoms, rows, cell, warnings, sites = null, operations = null) {
  const bondMap = new Map();
  if (rows.length > MAX_BOND_ROWS) {
    throw new Error(`The CIF has ${rows.length} geometry-bond rows; the limit is ${MAX_BOND_ROWS}.`);
  }
  const byLabel = new Map();
  for (const atom of atoms) {
    if (!byLabel.has(atom.label)) byLabel.set(atom.label, []);
    byLabel.get(atom.label).push(atom);
  }

  let candidateComparisons = 0;
  for (const row of rows) {
    candidateComparisons += (byLabel.get(row.label1)?.length ?? 0) * (byLabel.get(row.label2)?.length ?? 0);
    if (candidateComparisons > MAX_BOND_CANDIDATE_COMPARISONS) {
      throw new Error('Explicit bond matching would require too many atom comparisons.');
    }
  }

  const sitesByLabel = new Map((sites ?? []).map((site) => [site.label, site]));
  let unmatchedRows = 0;
  for (const row of rows) {
    const atomsA = byLabel.get(row.label1) ?? [];
    const atomsB = byLabel.get(row.label2) ?? [];
    if (!atomsA.length || !atomsB.length) {
      unmatchedRows += 1;
      continue;
    }

    for (const atomA of atomsA) {
      let best = exactBondForAtom(atomA, row, atomsB, sitesByLabel, operations, cell);
      if (!best) {
        for (const atomB of atomsB) {
          const candidate = nearestImage(atomA, atomB, cell, Number.isFinite(row.distance) ? row.distance : null);
          if (atomA.id === atomB.id && candidate.shift.every((value) => value === 0)) continue;
          if (!best || candidate.score < best.score) best = { ...candidate, atomB };
        }
      }
      const tolerance = Number.isFinite(row.distance) ? Math.max(0.12, row.distance * 0.06) : 0.25;
      if (best && (!Number.isFinite(row.distance) || best.score <= tolerance)) {
        addBond(bondMap, canonicalBond(atomA, best.atomB, best.shift, 'explicit', best.distance, row.type));
      } else {
        unmatchedRows += 1;
      }
    }
  }

  if (unmatchedRows) warnings.push(`${unmatchedRows} explicit bond instances could not be matched.`);

  if (atoms.length > MAX_INFERENCE_ATOMS) {
    warnings.push(`Distance-based bond inference was skipped above ${MAX_INFERENCE_ATOMS} expanded atoms.`);
    return [...bondMap.values()];
  }

  const bondedPairs = new Set([...bondMap.values()].map((bond) => [bond.a, bond.b].sort().join('|')));
  let inferredCount = 0;
  for (let i = 0; i < atoms.length; i += 1) {
    for (let j = i + 1; j < atoms.length; j += 1) {
      const atomA = atoms[i];
      const atomB = atoms[j];
      const atomPair = [atomA.id, atomB.id].sort().join('|');
      if (bondedPairs.has(atomPair)) continue;
      if (!SUPPORTED_ELEMENTS.has(atomA.element) || !SUPPORTED_ELEMENTS.has(atomB.element)) continue;
      if (atomA.element === 'H' && atomB.element === 'H') continue;
      const nearest = nearestImage(atomA, atomB, cell);
      const radiusSum = (COVALENT_RADII[atomA.element] ?? 0.8) + (COVALENT_RADII[atomB.element] ?? 0.8);
      const minimum = Math.max(0.4, radiusSum * 0.65);
      const maximum = radiusSum + 0.32;
      if (nearest.distance < minimum || nearest.distance > maximum) continue;
      const bond = canonicalBond(atomA, atomB, nearest.shift, 'inferred', nearest.distance);
      const key = bondKey(bond);
      if (!bondMap.has(key)) {
        addBond(bondMap, bond);
        bondedPairs.add(atomPair);
        inferredCount += 1;
      }
    }
  }

  if (inferredCount) warnings.push(`${inferredCount} bonds were inferred from covalent radii.`);
  return [...bondMap.values()];
}

function detectDisorder(block) {
  const groups = loopValues(block, '_atom_site_disorder_group') ?? [];
  const assemblies = loopValues(block, '_atom_site_disorder_assembly') ?? [];
  return [...groups, ...assemblies].some((value) => value !== undefined && value !== null && String(value).trim() !== '');
}

export function rebuildDerived(structure) {
  const atomMap = new Map(structure.atoms.map((atom) => [atom.id, atom]));
  const adjacency = new Map(structure.atoms.map((atom) => [atom.id, []]));

  for (const bond of structure.bonds) {
    if (!atomMap.has(bond.a) || !atomMap.has(bond.b)) continue;
    adjacency.get(bond.a).push({ id: bond.b, shift: bond.shift, bond });
    adjacency.get(bond.b).push({ id: bond.a, shift: scaleVec(bond.shift, -1), bond });
  }

  const offsets = new Map();
  let hasPeriodicShiftCycle = false;
  for (const atom of structure.atoms) {
    if (offsets.has(atom.id)) continue;
    offsets.set(atom.id, [0, 0, 0]);
    const queue = [atom.id];
    while (queue.length) {
      const currentId = queue.shift();
      const currentOffset = offsets.get(currentId);
      for (const neighbor of adjacency.get(currentId) ?? []) {
        const expectedOffset = addVec(currentOffset, neighbor.shift);
        const existingOffset = offsets.get(neighbor.id);
        if (!existingOffset) {
          offsets.set(neighbor.id, expectedOffset);
          queue.push(neighbor.id);
        } else if (existingOffset.some((value, index) => value !== expectedOffset[index])) {
          hasPeriodicShiftCycle = true;
        }
      }
    }
  }

  for (const atom of structure.atoms) {
    atom.displayOffset = offsets.get(atom.id) ?? [0, 0, 0];
    atom.displayFrac = addVec(atom.frac, atom.displayOffset);
    atom.cart = fractionalToCartesian(atom.frac, structure.cell);
    atom.displayCart = fractionalToCartesian(atom.displayFrac, structure.cell);
  }

  for (const bond of structure.bonds) {
    const atomA = atomMap.get(bond.a);
    const atomB = atomMap.get(bond.b);
    if (atomA && atomB) bond.distance = periodicCartesianDistance(atomA.frac, atomB.frac, bond.shift, structure.cell);
  }

  structure.atomMap = atomMap;
  structure.adjacency = adjacency;
  structure.components = connectedComponents(structure);
  structure.hasPeriodicShiftCycle = hasPeriodicShiftCycle;
  return structure;
}

export function connectedComponents(structure) {
  const seen = new Set();
  const components = [];
  for (const atom of structure.atoms) {
    if (seen.has(atom.id)) continue;
    const component = [];
    const queue = [atom.id];
    seen.add(atom.id);
    while (queue.length) {
      const id = queue.shift();
      component.push(id);
      for (const neighbor of structure.adjacency?.get(id) ?? []) {
        if (!seen.has(neighbor.id)) {
          seen.add(neighbor.id);
          queue.push(neighbor.id);
        }
      }
    }
    components.push(component);
  }
  return components;
}

export function composition(structureOrAtoms) {
  const atoms = Array.isArray(structureOrAtoms) ? structureOrAtoms : structureOrAtoms.atoms;
  const counts = new Map();
  for (const atom of atoms) counts.set(atom.element, (counts.get(atom.element) ?? 0) + 1);
  const order = [...counts.keys()].sort((a, b) => {
    if (a === 'C') return -1;
    if (b === 'C') return 1;
    if (a === 'H') return b === 'C' ? 1 : -1;
    if (b === 'H') return a === 'C' ? -1 : 1;
    return a.localeCompare(b);
  });
  return order.map((element) => `${element}${counts.get(element) === 1 ? '' : counts.get(element)}`).join(' ');
}

export function cloneStructure(structure) {
  const clone = {
    ...structure,
    atoms: structure.atoms.map((atom) => ({ ...atom, frac: [...atom.frac] })),
    bonds: structure.bonds.map((bond) => ({ ...bond, shift: [...bond.shift] })),
    warnings: [...structure.warnings],
    editErrors: [...structure.editErrors],
  };
  delete clone.atomMap;
  delete clone.adjacency;
  delete clone.components;
  return rebuildDerived(clone);
}

export function parseCrystal(cifText, sourceName = 'structure.cif') {
  const parsed = parseCif(cifText);
  const blockEntry = Object.entries(parsed).find(([, block]) => (
    Object.keys(block).some((tag) => tag.toLowerCase() === '_atom_site_label')
  ));
  if (!blockEntry) throw new Error('No CIF data block with atom sites was found.');

  const [blockName, rawBlock] = blockEntry;
  const block = blockByLowercaseTag(rawBlock);
  const cell = {
    a: cleanNumber(firstValue(block, '_cell_length_a'), '_cell_length_a'),
    b: cleanNumber(firstValue(block, '_cell_length_b'), '_cell_length_b'),
    c: cleanNumber(firstValue(block, '_cell_length_c'), '_cell_length_c'),
    alpha: cleanNumber(firstValue(block, '_cell_angle_alpha'), '_cell_angle_alpha'),
    beta: cleanNumber(firstValue(block, '_cell_angle_beta'), '_cell_angle_beta'),
    gamma: cleanNumber(firstValue(block, '_cell_angle_gamma'), '_cell_angle_gamma'),
  };
  validateCellParameters(cell);
  cell.matrix = cellMatrix(cell);
  cell.inverse = invertMatrix([
    [cell.matrix[0][0], cell.matrix[1][0], cell.matrix[2][0]],
    [cell.matrix[0][1], cell.matrix[1][1], cell.matrix[2][1]],
    [cell.matrix[0][2], cell.matrix[1][2], cell.matrix[2][2]],
  ]);

  const sites = extractAtomSites(block);
  const warnings = [];
  const operationTexts = loopValues(block, '_space_group_symop_operation_xyz', '_symmetry_equiv_pos_as_xyz');
  const hallSymbolValue = firstValue(block, '_space_group_name_hall', '_symmetry_space_group_name_hall');
  const hallSymbol = hallSymbolValue === undefined ? null : String(hallSymbolValue).trim();
  const spaceGroupNameTags = ['_space_group_name_h-m_alt', '_symmetry_space_group_name_h-m'];
  const spaceGroupNumberTags = ['_space_group_it_number', '_symmetry_int_tables_number'];
  const spaceGroupNames = spaceGroupNameTags
    .filter((tag) => block[tag])
    .flatMap((tag) => {
      const values = itemValues(block[tag]);
      return values?.length ? values : [undefined];
    });
  const spaceGroupNumbers = spaceGroupNumberTags
    .filter((tag) => block[tag])
    .flatMap((tag) => {
      const values = itemValues(block[tag]);
      return values?.length ? values : [undefined];
    });
  const knownSpaceGroupNames = spaceGroupNames.filter((value) => value !== undefined && value !== null && !['.', '?'].includes(String(value).trim()));
  const knownSpaceGroupNumbers = spaceGroupNumbers.filter((value) => value !== undefined && value !== null && !['.', '?'].includes(String(value).trim()));
  const hasP1Metadata = knownSpaceGroupNames.length + knownSpaceGroupNumbers.length > 0;
  const isP1 = hasP1Metadata
    && knownSpaceGroupNames.every((value) => String(value).replace(/[\s_]+/g, '').toUpperCase() === 'P1')
    && knownSpaceGroupNumbers.every((value) => Number(value) === 1);
  let atoms;
  let operations = null;
  if (operationTexts?.length) {
    if (operationTexts.length > MAX_SYMMETRY_OPERATIONS) {
      throw new Error(`The CIF has ${operationTexts.length} symmetry operations; the limit is ${MAX_SYMMETRY_OPERATIONS}.`);
    }
    if (sites.length * operationTexts.length > MAX_EXPANDED_ATOMS) {
      throw new Error(`Symmetry expansion would exceed the ${MAX_EXPANDED_ATOMS}-atom limit.`);
    }
    operations = operationTexts.map(parseSymmetryOperation);
    atoms = buildExpandedAtomsFromOperations(sites, operations, cell, warnings);
  } else {
    if (!hallSymbol && !isP1) {
      throw new Error('Explicit symmetry operations or a Hall symbol are required for non-P1 structures.');
    }
    atoms = buildExpandedAtomsWithLibrary(cifText, blockName, sites, cell, warnings, hallSymbol);
  }
  if (atoms.length > MAX_EXPANDED_ATOMS) {
    throw new Error(`The expanded structure has ${atoms.length} atoms; the limit is ${MAX_EXPANDED_ATOMS}.`);
  }

  const bondRows = explicitBondRows(block);
  const editErrors = [];
  if (sites.some((site) => !Number.isFinite(site.occupancy) || Math.abs(site.occupancy - 1) > 1e-6)) {
    editErrors.push('Partial occupancy is not supported for editing.');
  }
  if (detectDisorder(block)) editErrors.push('Disordered atom sites are not supported for editing.');
  if (bondRows.some((row) => row.type !== null && row.type !== 'S')) {
    editErrors.push('Non-single or unknown explicit bond types are not supported for editing.');
  }
  const unsupported = [...new Set(atoms.map((atom) => atom.element).filter((element) => !SUPPORTED_ELEMENTS.has(element)))];
  if (unsupported.length) editErrors.push(`Unsupported elements: ${unsupported.join(', ')}.`);

  const structure = {
    sourceName,
    cifText,
    blockName,
    cell,
    spaceGroup: String(firstValue(
      block,
      '_space_group_name_h-m_alt',
      '_symmetry_space_group_name_h-m',
      '_space_group_name_hall',
      '_symmetry_space_group_name_hall',
    ) ?? 'Unknown'),
    spaceGroupNumber: firstValue(block, '_space_group_it_number', '_symmetry_int_tables_number') ?? null,
    asymmetricAtomCount: sites.length,
    atoms,
    bonds: [],
    warnings,
    editErrors,
  };
  structure.bonds = buildBonds(atoms, bondRows, cell, warnings, sites, operations);
  if (!structure.bonds.length && atoms.length > MAX_INFERENCE_ATOMS) {
    editErrors.push('No explicit bonds were available, and this structure is too large for browser-side bond inference.');
  }
  rebuildDerived(structure);
  if (structure.hasPeriodicShiftCycle) {
    editErrors.push('Periodic polymeric connectivity is not supported for branch editing.');
  }
  return structure;
}

export function vectorBetween(structure, fromId, toId) {
  const from = structure.atomMap.get(fromId);
  const to = structure.atomMap.get(toId);
  if (!from || !to) throw new Error('The selected atoms no longer exist.');
  return subVec(to.displayCart, from.displayCart);
}

export function vectorLength(vector) {
  return norm(vector);
}

export function normalized(vector) {
  const length = norm(vector);
  if (length < 1e-12) throw new Error('Cannot normalize a zero-length vector.');
  return scaleVec(vector, 1 / length);
}

export function addVectors(a, b) {
  return addVec(a, b);
}

export function scaleVector(a, scale) {
  return scaleVec(a, scale);
}

export function supportedElements() {
  return new Set(SUPPORTED_ELEMENTS);
}
