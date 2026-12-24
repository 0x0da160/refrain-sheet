// SPDX-License-Identifier: MIT
/**
 * The gamma, beta, error and Bessel functions, which the probability and
 * engineering functions are made of, and a search for where a function
 * reaches a value.
 */

/** Terms after which a series or a fraction that does not settle is left as it is. */
const MOST_TERMS = 10_000;
const TINY = 1e-300;
const EPSILON = 1e-17;

// ----- Gamma -----

/** Lanczos' approximation with 15 terms, right to about 15 digits. */
const LANCZOS_G = 607 / 128;
const LANCZOS = [
  0.9999999999999971, 57.15623566586292, -59.59796035547549, 14.136097974741746, -0.4919138160976202,
  3.399464998481189e-5, 4.652362892704858e-5, -9.837447530487956e-5, 0.0001580887032249125,
  -0.00021026444172410488, 0.00021743961811521265, -0.0001643181065367639, 8.441822398385275e-5,
  -2.6190838401581408e-5, 3.6899182659531625e-6,
];

function lanczosSum(x: number): number {
  let sum = LANCZOS[0];
  for (let i = 1; i < LANCZOS.length; i++) {
    sum += LANCZOS[i] / (x + i);
  }
  return sum;
}

/** Up to here a sum of logarithms is right to more digits than the approximation. */
const SMALL_WHOLE = 256;
const LOG_FACTORIALS = [0, 0];

/** The logarithm of `n!` for a whole number. */
function logFactorial(n: number): number {
  if (n >= SMALL_WHOLE) {
    return logGamma(n + 1);
  }
  while (LOG_FACTORIALS.length <= n) {
    LOG_FACTORIALS.push(LOG_FACTORIALS.length < 171 ? Math.log(factorialOf(LOG_FACTORIALS.length)) : NaN);
    const last = LOG_FACTORIALS.length - 1;
    if (Number.isNaN(LOG_FACTORIALS[last])) {
      LOG_FACTORIALS[last] = LOG_FACTORIALS[last - 1] + Math.log(last);
    }
  }
  return LOG_FACTORIALS[n];
}

function factorialOf(n: number): number {
  let product = 1;
  for (let i = 2; i <= n; i++) {
    product *= i;
  }
  return product;
}

/** The logarithm of the gamma function above 0. */
export function logGamma(x: number): number {
  if (Number.isInteger(x) && x > 0 && x <= SMALL_WHOLE) {
    return logFactorial(x - 1);
  }
  if (x < 0.5) {
    return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - logGamma(1 - x);
  }
  const base = x - 1 + LANCZOS_G + 0.5;
  return (x - 0.5) * Math.log(base) - base + Math.log(Math.sqrt(2 * Math.PI) * lanczosSum(x - 1));
}

/** The gamma function; not a number at 0 and at the whole numbers below it. */
export function gamma(x: number): number {
  if (Number.isInteger(x)) {
    return x <= 0 ? NaN : x > 171 ? Infinity : factorialOf(x - 1);
  }
  if (x < 0.5) {
    return Math.PI / (Math.sin(Math.PI * x) * gamma(1 - x));
  }
  const base = x - 1 + LANCZOS_G + 0.5;
  // In two steps: one power would be too large before the number itself is.
  const half = base ** ((x - 0.5) / 2);
  return Math.sqrt(2 * Math.PI) * lanczosSum(x - 1) * half * Math.exp(-base) * half;
}

/** The share of the gamma function of `a` below `x`, and the one above it. */
export function gammaShares(a: number, x: number): { below: number; above: number } {
  if (x <= 0) {
    return { below: 0, above: 1 };
  }
  if (x === Infinity) {
    return { below: 1, above: 0 };
  }
  const front = Math.exp(gammaExponent(a, x));
  if (x < a + 1) {
    let term = 1 / a;
    let sum = term;
    for (let n = 1; n < MOST_TERMS && Math.abs(term) > Math.abs(sum) * EPSILON; n++) {
      term *= x / (a + n);
      sum += term;
    }
    const below = Math.min(1, front * sum);
    return { below, above: 1 - below };
  }
  const above = Math.min(
    1,
    front *
      fraction(
        (n) => (n === 0 ? 1 : -n * (n - a)),
        (n) => x + 2 * n + 1 - a,
      ),
  );
  return { below: 1 - above, above };
}

/** How dense the gamma distribution with the shape `a` is at `x`. */
export const gammaDensity = (a: number, x: number): number => Math.exp(gammaExponent(a, x)) / x;

/** `a ln x − x − ln Γ(a)`, whose terms are large and nearly cancel for a large `a`. */
function gammaExponent(a: number, x: number): number {
  if (a < 100) {
    return a * Math.log(x) - x - logGamma(a);
  }
  const off = (x - a) / a;
  return a * logMinus(off) - gammaCorrection(a) + 0.5 * Math.log(a / (2 * Math.PI));
}

/** `ln(1 + t) − t`, right also for a small `t`. */
function logMinus(t: number): number {
  if (Math.abs(t) > 0.1) {
    return Math.log1p(t) - t;
  }
  let sum = 0;
  let power = t;
  for (let n = 2; n < 40; n++) {
    power *= -t;
    sum += power / n;
  }
  return sum;
}

/** What Stirling's formula leaves out of the logarithm of the gamma function. */
function gammaCorrection(a: number): number {
  const square = 1 / (a * a);
  return (1 / 12 - square * (1 / 360 - square * (1 / 1260 - square * (1 / 1680 - square * (1 / 1188))))) / a;
}

/** `a(0) / (b(0) + a(1) / (b(1) + …))`, worked out by Lentz's method. */
function fraction(a: (n: number) => number, b: (n: number) => number): number {
  const kept = (value: number): number => (Math.abs(value) < TINY ? TINY : value);
  let d = 1 / kept(b(0));
  let c = 1 / TINY;
  let value = a(0) * d;
  for (let n = 1; n < MOST_TERMS; n++) {
    d = 1 / kept(b(n) + a(n) * d);
    c = kept(b(n) + a(n) / c);
    const step = c * d;
    value *= step;
    if (Math.abs(step - 1) < 1e-16) {
      break;
    }
  }
  return value;
}

// ----- Beta -----

/** The logarithm of the beta function. */
export function logBeta(a: number, b: number): number {
  const sum = a + b;
  const [small, large] = [Math.min(a, b), Math.max(a, b)];
  if (large < 100) {
    return logGamma(a) + logGamma(b) - logGamma(sum);
  }
  if (small < 100) {
    // The logarithms of the two large ones are nearly the same: only what differs is worked out.
    const between = -(large - 0.5) * Math.log1p(small / large) - small * Math.log(sum) + small;
    return logGamma(small) + between + gammaCorrection(large) - gammaCorrection(sum);
  }
  return (
    0.5 * Math.log((2 * Math.PI * sum) / (a * b)) +
    a * Math.log(a / sum) +
    b * Math.log(b / sum) +
    gammaCorrection(a) +
    gammaCorrection(b) -
    gammaCorrection(sum)
  );
}

/** The share of the beta function of `a` and `b` below `x`, where `rest` is `1 − x` with all its digits. */
export function betaShare(x: number, a: number, b: number, rest = 1 - x): number {
  if (x <= 0) {
    return 0;
  }
  if (rest <= 0) {
    return 1;
  }
  if (x > (a + 1) / (a + b + 2)) {
    return 1 - betaBelow(rest, b, a, x);
  }
  return betaBelow(x, a, b, rest);
}

/** `xᵃ (1 − x)ᵇ / B(a, b)`, where `rest` is `1 − x` with all its digits. */
export function betaFront(x: number, a: number, b: number, rest = 1 - x): number {
  const [left, right] = [
    x > 0.5 ? Math.log1p(-rest) : Math.log(x),
    rest > 0.5 ? Math.log1p(-x) : Math.log(rest),
  ];
  return Math.exp(a * left + b * right - logBeta(a, b));
}

function betaBelow(x: number, a: number, b: number, rest: number): number {
  const front = betaFront(x, a, b, rest);
  const term = (n: number): number => {
    if (n === 0) {
      return 1;
    }
    const m = Math.floor(n / 2);
    return n % 2 === 0
      ? (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m))
      : (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));
  };
  return Math.min(1, (front * fraction(term, () => 1)) / a);
}

// ----- The error function and the normal distribution -----

export function erf(x: number): number {
  const { below } = gammaShares(0.5, x * x);
  return x < 0 ? -below : below;
}

/** `1 − erf(x)`, with all its digits for a large `x`. */
export function erfc(x: number): number {
  const { below, above } = gammaShares(0.5, x * x);
  return x < 0 ? 1 + below : above;
}

/** The share of a normal distribution below `z` standard deviations from its mean. */
export const normalShare = (z: number): number => erfc(-z / Math.SQRT2) / 2;
export const normalDensity = (z: number): number => Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI);

const [CENTER_TOP, CENTER_BOTTOM, TAIL_TOP, TAIL_BOTTOM] = [
  [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1,
    2.506628277459239,
  ],
  [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1,
    -1.328068155288572e1, 1,
  ],
  [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968,
    2.938163982698783,
  ],
  [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416, 1],
];

const polynomial = (coefficients: readonly number[], x: number): number =>
  coefficients.reduce((sum, coefficient) => sum * x + coefficient, 0);

/** Where the share `p` of a normal distribution lies below: Acklam's approximation, made exact by two steps. */
export function normalInverse(p: number): number {
  if (p <= 0 || p >= 1) {
    return NaN;
  }
  if (p > 0.5) {
    return -normalInverse(1 - p);
  }
  let z: number;
  if (p < 0.02425) {
    const q = Math.sqrt(-2 * Math.log(p));
    z = polynomial(TAIL_TOP, q) / polynomial(TAIL_BOTTOM, q);
  } else {
    const q = p - 0.5;
    z = (polynomial(CENTER_TOP, q * q) * q) / polynomial(CENTER_BOTTOM, q * q);
  }
  for (let i = 0; i < 2; i++) {
    const off = (normalShare(z) - p) / normalDensity(z);
    z -= off / (1 + (z * off) / 2);
  }
  return z;
}

// ----- Searching -----

/**
 * Where a function that only grows (or only falls) reaches `target`, between
 * `low` and `high`, which are widened by doubling while it is not between
 * them and `open` allows it. Not a number when it never is.
 */
export function whereReached(
  value: (x: number) => number,
  target: number,
  low: number,
  high: number,
  open = false,
): number {
  let [from, to] = [low, high];
  let [atFrom, atTo] = [value(from) - target, value(to) - target];
  for (let i = 0; open && i < 1100 && atFrom * atTo > 0; i++) {
    [from, atFrom] = [to, atTo];
    to *= 2;
    atTo = value(to) - target;
  }
  if (!(atFrom * atTo <= 0)) {
    return NaN;
  }
  // Halving, with a straight line drawn between the ends wherever that is quicker (the Illinois method).
  for (let i = 0; i < 400; i++) {
    if (atFrom === 0) {
      return settled(from);
    }
    if (atTo === 0) {
      return settled(to);
    }
    if (Math.abs(to - from) <= 4e-16 * Math.max(Math.abs(from), Math.abs(to))) {
      break;
    }
    const line = to - (atTo * (to - from)) / (atTo - atFrom);
    const middle =
      from > 0 && to > 0 && (to > 4 * from || from > 4 * to) ? Math.sqrt(from * to) : (from + to) / 2;
    const inside = line > Math.min(from, to) && line < Math.max(from, to);
    const next = i % 3 === 2 || !inside ? middle : line;
    const at = value(next) - target;
    if (Number.isNaN(at)) {
      return NaN;
    }
    if (at * atTo < 0) {
      [from, atFrom] = [to, atTo];
    } else {
      atFrom /= 2;
    }
    [to, atTo] = [next, at];
  }
  return settled(to);
}

/** Without the last digits, which are left over from trying and can differ between browsers. */
const settled = (value: number): number => Number(value.toPrecision(14));

// ----- Bessel functions -----

/** A whole turn of the cosine is this many steps of the sums below; they are exact to all digits from about 50. */
const BESSEL_STEPS = 200;

/** `Jₙ(x)` for a whole `n` of at least 0. */
export function besselJ(n: number, x: number): number {
  const size = Math.abs(x);
  if (size < 1e-300) {
    return n === 0 ? 1 : 0;
  }
  if (size * size < 4 * (n + 1)) {
    return besselSeries(n, x, -1);
  }
  // The mean of cos(nθ − x sin θ) over half a turn, taken at even steps.
  const steps = Math.max(BESSEL_STEPS, Math.ceil(2 * (size + n)) + 60);
  let sum = (1 + Math.cos(n * Math.PI)) / 2;
  for (let i = 1; i < steps; i++) {
    const angle = (Math.PI * i) / steps;
    sum += Math.cos(n * angle - x * Math.sin(angle));
  }
  return sum / steps;
}

/** `Iₙ(x)` for a whole `n` of at least 0. */
export const besselI = (n: number, x: number): number => besselSeries(n, x, 1);

/** `(x/2)ⁿ/n! · Σ (±x²/4)ᵏ / (k! (n+1)…(n+k))`, whose terms all have one sign for `sign` 1. */
function besselSeries(n: number, x: number, sign: 1 | -1): number {
  const quarter = (sign * x * x) / 4;
  let term = Math.exp(n * Math.log(Math.abs(x) / 2) - logGamma(n + 1));
  if (x === 0) {
    return n === 0 ? 1 : 0;
  }
  term *= x < 0 && n % 2 === 1 ? -1 : 1;
  let sum = term;
  for (let k = 1; k < MOST_TERMS && Math.abs(term) > Math.abs(sum) * EPSILON; k++) {
    term *= quarter / (k * (n + k));
    sum += term;
  }
  return sum;
}

/** `Kₙ(x)` for a whole `n` of at least 0 and an `x` above 0: the integral of `exp(−x cosh t) cosh nt`. */
export function besselK(n: number, x: number): number {
  const step = 1 / 32;
  let sum = Math.exp(-x) / 2;
  for (let i = 1; i < MOST_TERMS; i++) {
    const t = i * step;
    const term = (Math.exp(n * t - x * Math.cosh(t)) + Math.exp(-n * t - x * Math.cosh(t))) / 2;
    sum += term;
    if (term < sum * 1e-18 && x * Math.sinh(t) > n) {
      break;
    }
  }
  return sum * step;
}

const EULER = 0.5772156649015329;

/** `Yₙ(x)` for a whole `n` of at least 0 and an `x` above 0. */
export function besselY(n: number, x: number): number {
  let [before, value] = [besselYOf(0, x), besselYOf(1, x)];
  if (n === 0) {
    return before;
  }
  for (let k = 1; k < n; k++) {
    [before, value] = [value, ((2 * k) / x) * value - before];
  }
  return value;
}

/** `Y₀` and `Y₁`: by Neumann's sums of the `Jₙ`, whose terms do not cancel, and by an expansion for a large `x`. */
function besselYOf(n: 0 | 1, x: number): number {
  if (x > 25) {
    return besselLarge(n, x);
  }
  let sum = 0;
  for (let k = 1; k <= x + 20; k++) {
    const term = n === 0 ? besselJ(2 * k, x) : (besselJ(2 * k + 1, x) - besselJ(2 * k - 1, x)) / 2;
    sum += ((k % 2 === 0 ? 1 : -1) * term) / k;
  }
  const logarithm = (Math.log(x / 2) + EULER) * besselJ(n, x);
  return (2 / Math.PI) * (logarithm - 2 * sum - (n === 0 ? 0 : besselJ(0, x) / x));
}

function besselLarge(n: number, x: number): number {
  const mu = 4 * n * n;
  let [p, q, term] = [0, 0, 1];
  let smallest = Infinity;
  for (let k = 0; k < 60 && Math.abs(term) < smallest; k++) {
    smallest = Math.abs(term);
    if (k % 2 === 0) {
      p += (k % 4 === 0 ? 1 : -1) * term;
    } else {
      q += (k % 4 === 1 ? 1 : -1) * term;
    }
    term *= (mu - (2 * k + 1) ** 2) / ((k + 1) * 8 * x);
  }
  const angle = x - (n / 2 + 0.25) * Math.PI;
  return Math.sqrt(2 / (Math.PI * x)) * (p * Math.sin(angle) + q * Math.cos(angle));
}
