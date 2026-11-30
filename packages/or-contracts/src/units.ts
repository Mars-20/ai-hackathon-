import unitRegistry from "../schemas/units-v1.json";

export interface UnitSignature {
  dimensions: Readonly<Record<string, number>>;
  scaleNumerator: bigint;
  scaleDenominator: bigint;
}

type UnitRegistry = {
  atoms: Record<string, { dimensions: Record<string, number>; scale_numerator: number; scale_denominator: number }>;
};
const ATOMS: Readonly<Record<string, UnitSignature>> = Object.fromEntries(
  Object.entries((unitRegistry as UnitRegistry).atoms).map(([atom, definition]) => [atom, {
    dimensions: definition.dimensions,
    scaleNumerator: BigInt(definition.scale_numerator),
    scaleDenominator: BigInt(definition.scale_denominator),
  }]),
);

function gcd(left: bigint, right: bigint): bigint {
  let a = left < BigInt(0) ? -left : left;
  let b = right < BigInt(0) ? -right : right;
  while (b !== BigInt(0)) [a, b] = [b, a % b];
  return a === BigInt(0) ? BigInt(1) : a;
}

function reduce(numerator: bigint, denominator: bigint): [bigint, bigint] {
  const divisor = gcd(numerator, denominator);
  return [numerator / divisor, denominator / divisor];
}

function parseProduct(value: string): string[] | null {
  if (!value) return null;
  const parts = value.split("*");
  if (parts.some((part) => !part || !Object.prototype.hasOwnProperty.call(ATOMS, part))) return null;
  const sorted = [...parts].sort();
  if (parts.some((part, index) => part !== sorted[index])) return null;
  if (parts.includes("1") && (parts.length !== 1 || value !== "1")) return null;
  return parts;
}

/** Parses only the V1 canonical grammar: atom[*atom][/atom[*atom]], with sorted factors and no implicit conversion. */
export function parseUnit(unit: string): UnitSignature | null {
  if (unit.length > 64 || /\s/.test(unit)) return null;
  const divisions = unit.split("/");
  if (divisions.length > 2) return null;
  const numerator = parseProduct(divisions[0] ?? "");
  const denominator = divisions.length === 2 ? parseProduct(divisions[1] ?? "") : [];
  if (!numerator || !denominator) return null;
  if (divisions.length === 2 && (numerator.includes("1") || denominator.includes("1"))) return null;

  const dimensions: Record<string, number> = {};
  let scaleNumerator = BigInt(1);
  let scaleDenominator = BigInt(1);
  const applyAtom = (atom: string, exponent: 1 | -1) => {
    const signature = ATOMS[atom]!;
    for (const [dimension, power] of Object.entries(signature.dimensions)) {
      dimensions[dimension] = (dimensions[dimension] ?? 0) + power * exponent;
      if (dimensions[dimension] === 0) delete dimensions[dimension];
    }
    if (exponent === 1) {
      scaleNumerator *= signature.scaleNumerator;
      scaleDenominator *= signature.scaleDenominator;
    } else {
      scaleNumerator *= signature.scaleDenominator;
      scaleDenominator *= signature.scaleNumerator;
    }
    [scaleNumerator, scaleDenominator] = reduce(scaleNumerator, scaleDenominator);
  };
  numerator.forEach((atom) => applyAtom(atom, 1));
  denominator.forEach((atom) => applyAtom(atom, -1));
  return { dimensions, scaleNumerator, scaleDenominator };
}

export function multiplyUnitCodes(leftUnit: string, rightUnit: string): UnitSignature | null {
  const left = parseUnit(leftUnit);
  const right = parseUnit(rightUnit);
  if (!left || !right) return null;
  const dimensions = { ...left.dimensions };
  for (const [dimension, power] of Object.entries(right.dimensions)) {
    dimensions[dimension] = (dimensions[dimension] ?? 0) + power;
    if (dimensions[dimension] === 0) delete dimensions[dimension];
  }
  const [scaleNumerator, scaleDenominator] = reduce(
    left.scaleNumerator * right.scaleNumerator,
    left.scaleDenominator * right.scaleDenominator,
  );
  return { dimensions, scaleNumerator, scaleDenominator };
}

export function sameUnitSignature(left: UnitSignature, right: UnitSignature): boolean {
  const dimensions = Object.keys(left.dimensions).sort();
  const rightDimensions = Object.keys(right.dimensions).sort();
  return dimensions.length === rightDimensions.length
    && dimensions.every((dimension, index) => dimension === rightDimensions[index] && left.dimensions[dimension] === right.dimensions[dimension])
    && left.scaleNumerator === right.scaleNumerator
    && left.scaleDenominator === right.scaleDenominator;
}

export function unitCodesMatch(leftUnit: string, rightUnit: string): boolean {
  const left = parseUnit(leftUnit);
  const right = parseUnit(rightUnit);
  return left !== null && right !== null && sameUnitSignature(left, right);
}

export function productUnitMatches(leftUnit: string, rightUnit: string, expectedUnit: string): boolean {
  const product = multiplyUnitCodes(leftUnit, rightUnit);
  const expected = parseUnit(expectedUnit);
  return product !== null && expected !== null && sameUnitSignature(product, expected);
}
