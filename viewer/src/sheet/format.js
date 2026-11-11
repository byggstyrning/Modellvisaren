/**
 * Row 6 of a mall: a format for a column's values (docs/BESLUT.md 25).
 *
 * A format is `{{value}}` put into an expression, and it is read in the same
 * three steps, in the same order, as tools/table_from_mall.py reads one, so that
 * the table the app writes is the table that script makes from an IFC:
 *
 *   1. the quantity pipeline's own `scale({{value}}, factor, decimals)`: the
 *      number times the factor, rounded so; it stays a number
 *   2. IfcOpenShell's format language (`ifcopenshell.util.selector.format`), the
 *      value put in as a quoted text: `upper({{value}})`, `round({{value}}, 0.01)`,
 *      `{{value}} * 0.001`, `concat({{value}}, " m²")` ... - what comes out is text
 *   3. anything else, or what step 2 cannot read: the text with the value put
 *      where `{{value}}` stands (a web address)
 *
 * Step 2 is a port of that language, its grammar (`format_grammar`, a Lark
 * grammar) and what each of its functions does (`FormatTransformer`), from
 * IfcOpenShell 0.9.0.post1. Python's ways are part of the language and are
 * kept, not tidied: a number is printed as Python prints a float (2.0 is "2",
 * 0.30000000000000004 stays so), `round` rounds a Decimal half to even, a text
 * in quotes loses its backslashes, `title` is Python's. tools/check_ifccsv.py
 * holds every function to the real one.
 *
 * Pure: no DOM.
 */

// ---------------------------------------------------------------- Python's values

/** Thrown where Python would raise: the format is then not the language's (step 3). */
class PyError extends Error {}

const fail = (message) => {
  throw new PyError(message);
};

const WHITE = /^[\s\u001c-\u001f\u0085]+|[\s\u001c-\u001f\u0085]+$/g;
const DIGITS = "\\d(?:_?\\d)*";
const FLOAT_TEXT = new RegExp(`^[+-]?(?:(?:${DIGITS})(?:\\.(?:${DIGITS})?)?|\\.${DIGITS})(?:[eE][+-]?${DIGITS})?$`);
const INT_TEXT = new RegExp(`^[+-]?${DIGITS}$`);

/** Python's float(text). */
function pyFloat(value) {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  if (typeof value !== "string") {
    fail(`float() of ${pyRepr(value)}`);
  }
  const text = value.replace(WHITE, "");
  const special = /^([+-]?)(inf|infinity|nan)$/i.exec(text);
  if (special) {
    return special[2].toLowerCase() === "nan" ? NaN : special[1] === "-" ? -Infinity : Infinity;
  }
  if (!FLOAT_TEXT.test(text)) {
    fail(`could not convert string to float: ${pyRepr(value)}`);
  }
  return Number(text.replace(/_/g, ""));
}

/** Python's int(text), as a BigInt. */
function pyInt(value) {
  if (typeof value !== "string") {
    fail(`int() of ${pyRepr(value)}`);
  }
  const text = value.replace(WHITE, "");
  if (!INT_TEXT.test(text)) {
    fail(`invalid literal for int(): ${pyRepr(value)}`);
  }
  return BigInt(text.replace(/_/g, ""));
}

/** int(x) of a float: toward zero. */
function truncate(x) {
  if (!Number.isFinite(x)) {
    fail("cannot convert float to integer");
  }
  return BigInt(Math.trunc(x));
}

/** A float as Python's repr() prints it: the shortest digits that read back, 2.0, 1e+16, 1e-05. */
export function pyFloatRepr(x) {
  if (Number.isNaN(x)) {
    return "nan";
  }
  if (!Number.isFinite(x)) {
    return x > 0 ? "inf" : "-inf";
  }
  if (x === 0) {
    return Object.is(x, -0) ? "-0.0" : "0.0";
  }
  const sign = x < 0 ? "-" : "";
  const [mantissa, power] = Math.abs(x).toExponential().split("e");
  const digits = mantissa.replace(".", "");
  const exponent = Number(power);
  if (exponent < -4 || exponent >= 16) {
    const rest = digits.slice(1);
    const e = Math.abs(exponent);
    return `${sign}${digits[0]}${rest ? `.${rest}` : ""}e${exponent < 0 ? "-" : "+"}${e < 10 ? `0${e}` : e}`;
  }
  if (exponent < 0) {
    return `${sign}0.${"0".repeat(-exponent - 1)}${digits}`;
  }
  const whole = digits.length > exponent + 1 ? digits.slice(0, exponent + 1) : digits.padEnd(exponent + 1, "0");
  const fraction = digits.slice(exponent + 1);
  return `${sign}${whole}.${fraction || "0"}`;
}

/** A text as Python's repr() quotes it. */
function reprText(text) {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (ch === "\\" || ch === quote) {
      out += `\\${ch}`;
    } else if (ch === "\n") {
      out += "\\n";
    } else if (ch === "\r") {
      out += "\\r";
    } else if (ch === "\t") {
      out += "\\t";
    } else if (code < 0x20 || code === 0x7f) {
      out += `\\x${code.toString(16).padStart(2, "0")}`;
    } else {
      out += ch;
    }
  }
  return `${quote}${out}${quote}`;
}

function pyRepr(value) {
  if (value === null || value === undefined) {
    return "None";
  }
  if (typeof value === "string") {
    return reprText(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(pyRepr).join(", ")}]`;
  }
  return pyStr(value);
}

/** Python's str(value), for the values the language has: texts, None, lists, True and False. */
function pyStr(value) {
  if (value === null || value === undefined) {
    return "None";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "boolean") {
    return value ? "True" : "False";
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "number") {
    return pyFloatRepr(value);
  }
  if (Array.isArray(value)) {
    return pyRepr(value);
  }
  return String(value);
}

/** What the arithmetic gives back: a whole number as one ("2"), else the float as Python prints it. */
function arithmetic(result) {
  return result % 1 === 0 ? BigInt(result).toString() : pyFloatRepr(result);
}

/** A term of + - * /: "None" and nothing are 0. */
const term = (value, none = 0) => (value === "None" || value === null || value === undefined ? none : pyFloat(value));

/** Python's a % b for floats: the sign of b. */
function pyMod(a, b) {
  const r = a % b;
  return r !== 0 && (r < 0) !== (b < 0) ? r + b : r;
}

/** Python's round(x) of a float, to a whole number: half to even, on the float as it is. */
function roundHalfEven(x) {
  if (Number.isNaN(x)) {
    fail("cannot convert float NaN to integer");
  }
  if (!Number.isFinite(x)) {
    fail("cannot convert float infinity to integer");
  }
  const floor = Math.floor(x);
  const part = x - floor;
  if (part > 0.5) {
    return floor + 1;
  }
  if (part < 0.5) {
    return floor;
  }
  return floor % 2 === 0 ? floor : floor + 1;
}

/** A float as exactly the fraction it is: `{ numerator, denominator }`, BigInts, the denominator a power of two. */
function exactly(x) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const high = view.getUint32(0);
  const low = view.getUint32(4);
  const negative = high >>> 31 === 1;
  const biased = (high >>> 20) & 0x7ff;
  let mantissa = (BigInt(high & 0xfffff) << 32n) | BigInt(low);
  let power;
  if (biased === 0) {
    power = -1074;
  } else {
    mantissa |= 1n << 52n;
    power = biased - 1075;
  }
  const numerator = power >= 0 ? mantissa << BigInt(power) : mantissa;
  const denominator = power >= 0 ? 1n : 1n << BigInt(-power);
  return { numerator: negative ? -numerator : numerator, denominator };
}

/** n / d to a whole number, half to even (d > 0). */
function divideHalfEven(n, d) {
  const negative = n < 0n;
  const m = negative ? -n : n;
  let q = m / d;
  const twice = 2n * (m % d);
  if (twice > d || (twice === d && q % 2n === 1n)) {
    q += 1n;
  }
  return negative ? -q : q;
}

/** Python's f"{x:.{places}f}": the float as it exactly is, to so many decimals, half to even. */
export function pyFixed(x, places) {
  if (Number.isNaN(x)) {
    return "nan";
  }
  if (!Number.isFinite(x)) {
    return x > 0 ? "inf" : "-inf";
  }
  const { numerator, denominator } = exactly(x);
  const scaled = divideHalfEven(numerator * 10n ** BigInt(places), denominator);
  const negative = scaled < 0n || (scaled === 0n && (x < 0 || Object.is(x, -0)));
  const digits = (scaled < 0n ? -scaled : scaled).toString().padStart(places + 1, "0");
  const whole = digits.slice(0, digits.length - places);
  return `${negative ? "-" : ""}${whole}${places > 0 ? `.${digits.slice(-places)}` : ""}`;
}

/** Python's round(x, places) of a float: the float as it is, rounded half to even, read back as a float. */
export function pyRound(x, places) {
  if (!Number.isFinite(x)) {
    return x;
  }
  return Number(pyFixed(x, places));
}

/** Digits with a comma between each three, as Python's "{:,}" puts them. */
const grouped = (digits) => digits.replace(/\B(?=(\d{3})+$)/g, ",");

/** Python's "{:,}".format(x), of an int (BigInt) or a float. */
function withCommas(value) {
  if (typeof value === "bigint") {
    const text = value.toString();
    return text.startsWith("-") ? `-${grouped(text.slice(1))}` : grouped(text);
  }
  const text = pyFloatRepr(value);
  const found = /^(-?)(\d+)(.*)$/.exec(text);
  return found ? `${found[1]}${grouped(found[2])}${found[3]}` : text;
}

// ---------------------------------------------------------------- Python's Decimal, as `round` uses it

const PRECISION = 28;

/** Decimal(text): `{ negative, coefficient, exponent }`, or null where Python raises InvalidOperation. */
function parseDecimal(value) {
  const text = String(value).replace(WHITE, "");
  const found = new RegExp(`^([+-]?)(?:(${DIGITS})?(?:\\.(${DIGITS})?)?)(?:[eE]([+-]?${DIGITS}))?$`).exec(text);
  if (found && (found[2] !== undefined || found[3] !== undefined)) {
    const whole = (found[2] ?? "").replace(/_/g, "");
    const fraction = (found[3] ?? "").replace(/_/g, "");
    return {
      negative: found[1] === "-",
      coefficient: BigInt(`${whole}${fraction}` || "0"),
      exponent: Number((found[4] ?? "0").replace(/_/g, "")) - fraction.length,
    };
  }
  if (/^[+-]?(inf|infinity|s?nan\d*)$/i.test(text)) {
    return { special: text.replace(/^[+-]/, "").toLowerCase() };
  }
  return null;
}

const digitCount = (n) => (n === 0n ? 1 : (n < 0n ? -n : n).toString().length);

/** A decimal as Python's str() of a Decimal writes it: 2.34, 0.00, 1.2E+3. */
function decimalText({ negative, coefficient, exponent }) {
  const digits = coefficient.toString();
  const adjusted = exponent + digits.length - 1;
  let body;
  if (exponent <= 0 && adjusted >= -6) {
    if (exponent === 0) {
      body = digits;
    } else if (digits.length > -exponent) {
      body = `${digits.slice(0, digits.length + exponent)}.${digits.slice(digits.length + exponent)}`;
    } else {
      body = `0.${"0".repeat(-exponent - digits.length)}${digits}`;
    }
  } else {
    body = `${digits[0]}${digits.length > 1 ? `.${digits.slice(1)}` : ""}E${adjusted >= 0 ? "+" : ""}${adjusted}`;
  }
  return `${negative ? "-" : ""}${body}`;
}

/**
 * `round` of the format language: round(Decimal(value) / Decimal(nearest)) *
 * Decimal(nearest), the division to 28 digits and the rounding half to even, as
 * Python's decimal module does them. Gives the text Python's code gives back.
 */
function roundDecimal(given, nearestText) {
  const value = parseDecimal(given);
  if (value === null) {
    // 0.9.0: a value that is no number is handed back as it is.
    return given;
  }
  const nearest = parseDecimal(nearestText);
  if (value.special || !nearest || nearest.special) {
    fail("round() of a value that is no finite number");
  }
  if (nearest.coefficient === 0n) {
    fail("division by zero");
  }
  // value / nearest = (c1 / c2) * 10^(e1 - e2), first to 28 digits.
  let quotient = 0n;
  let power = 0;
  if (value.coefficient !== 0n) {
    const shift = Math.max(0, PRECISION + digitCount(nearest.coefficient) - digitCount(value.coefficient) + 1);
    const scaled = value.coefficient * 10n ** BigInt(shift);
    let q = scaled / nearest.coefficient;
    const r = scaled % nearest.coefficient;
    const drop = digitCount(q) - PRECISION;
    if (drop > 0) {
      const unit = 10n ** BigInt(drop);
      const kept = q / unit;
      const left = (q % unit) * nearest.coefficient + r;
      const whole = unit * nearest.coefficient;
      q = 2n * left > whole || (2n * left === whole && kept % 2n === 1n) ? kept + 1n : kept;
      power = drop - shift + value.exponent - nearest.exponent;
    } else {
      // Exact or short enough: what is left over decides, half to even on the last digit kept.
      const twice = 2n * r;
      if (twice > nearest.coefficient || (twice === nearest.coefficient && q % 2n === 1n)) {
        q += 1n;
      }
      power = -shift + value.exponent - nearest.exponent;
    }
    quotient = q;
  }
  // round(): to a whole number, half to even.
  let whole;
  if (power >= 0) {
    whole = quotient * 10n ** BigInt(power);
  } else {
    whole = divideHalfEven(quotient, 10n ** BigInt(-power));
  }
  if (value.negative) {
    whole = -whole;
  }
  // int * Decimal: the coefficient times the whole number, at the exponent of `nearest`.
  let coefficient = (whole < 0n ? -whole : whole) * nearest.coefficient;
  let exponent = nearest.exponent;
  const extra = digitCount(coefficient) - PRECISION;
  if (extra > 0) {
    coefficient = divideHalfEven(coefficient, 10n ** BigInt(extra));
    exponent += extra;
  }
  const integral = nearest.exponent >= 0 || nearest.coefficient % 10n ** BigInt(-nearest.exponent) === 0n;
  if (integral) {
    const magnitude = exponent >= 0 ? coefficient * 10n ** BigInt(exponent) : coefficient / 10n ** BigInt(-exponent);
    return (whole < 0n ? -magnitude : magnitude).toString();
  }
  return decimalText({ negative: whole < 0n, coefficient, exponent });
}

// ---------------------------------------------------------------- ifcopenshell.util.unit.format_length

/** A fraction in lowest terms, the sign on the numerator: Python's Fraction(n, d). */
function fraction(n, d) {
  if (d === 0) {
    fail("Fraction(n, 0)");
  }
  const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
  const g = gcd(Math.abs(n), Math.abs(d)) || 1;
  const sign = d < 0 ? -1 : 1;
  return { numerator: (sign * n) / g, denominator: Math.abs(d) / g };
}

function imperial(value, precision, suppressZeroInches, inputUnit, outputUnit) {
  let feet;
  let inches;
  if (inputUnit === "foot") {
    feet = Math.trunc(value);
    inches = (value - feet) * 12;
  } else {
    inches = pyMod(value, 12);
    feet = roundHalfEven((value - inches) / 12);
  }
  if (!Number.isFinite(feet)) {
    fail("cannot convert float to integer");
  }
  const nearest = roundHalfEven(inches * precision);
  const frac = fraction(nearest, precision);
  const int = (n) => BigInt(n).toString();
  if (frac.denominator === 1) {
    if (suppressZeroInches && frac.numerator === 0) {
      return outputUnit === "foot" ? `${int(feet)}'` : `${int(feet * 12)}"`;
    }
    return outputUnit === "foot" ? `${int(feet)}' - ${int(frac.numerator)}"` : `${int(feet * 12 + frac.numerator)}"`;
  }
  if (frac.numerator > frac.denominator) {
    const remainder = ((frac.numerator % frac.denominator) + frac.denominator) % frac.denominator;
    const whole = Math.trunc((frac.numerator - remainder) / frac.denominator);
    return outputUnit === "foot"
      ? `${int(feet)}' - ${int(whole)} ${int(remainder)}/${int(frac.denominator)}"`
      : `${int(feet * 12 + whole)} ${int(remainder)}/${int(frac.denominator)}"`;
  }
  return outputUnit === "foot"
    ? `${int(feet)}' - 0 ${int(frac.numerator)}/${int(frac.denominator)}"`
    : `${int(feet * 12)} ${int(frac.numerator)}/${int(frac.denominator)}"`;
}

// ---------------------------------------------------------------- the grammar

const IGNORED = /[ \t\f\r\n]+/y;
/** ESCAPED_STRING: a quote, the least up to a quote not escaped, a quote. Never across a line break. */
const ESCAPED = /"([^\n]*?(?<!\\)(?:\\\\)*?)"/y;
const NUMBER = /(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?|\d+[eE][+-]?\d+|\d+/y;
const SIGNED_NUMBER = /[+-]?(?:(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?|\d+[eE][+-]?\d+|\d+)/y;
const SIGNED_INT = /[+-]?\d+/y;
const BOOLEAN = /true|True|TRUE|false|False|FALSE/y;
const FUNCTIONS = [
  "round(", "number(", "int(", "metric_length(", "imperial_length(", "lower(", "upper(", "title(", "concat(", "substr(",
  "sort(", "reverse(", "join(",
];

/**
 * The expression `text` as a tree: `{ op, args }`, a literal `{ text }` or
 * `{ variable }`. Throws where Lark would not read it.
 */
export function parseFormat(text) {
  let at = 0;
  const skip = () => {
    IGNORED.lastIndex = at;
    if (IGNORED.exec(text)) {
      at = IGNORED.lastIndex;
    }
  };
  const take = (pattern) => {
    skip();
    pattern.lastIndex = at;
    const found = pattern.exec(text);
    if (!found) {
      return null;
    }
    at = pattern.lastIndex;
    return found[0];
  };
  const literal = (word) => {
    skip();
    if (text.startsWith(word, at)) {
      at += word.length;
      return true;
    }
    return false;
  };
  const expect = (word) => {
    if (!literal(word)) {
      fail(`expected ${word} at ${at}`);
    }
  };
  const need = (pattern, what) => {
    const found = take(pattern);
    if (found === null) {
      fail(`expected ${what} at ${at}`);
    }
    return found;
  };
  const string = () => {
    const found = take(ESCAPED);
    return found === null ? null : found.slice(1, -1).replace(/\\/g, "");
  };

  const expression = () => {
    let left = product();
    for (;;) {
      if (literal("+")) {
        left = { op: "add", args: [left, product()] };
      } else if (literal("-")) {
        left = { op: "subtract", args: [left, product()] };
      } else {
        return left;
      }
    }
  };
  const product = () => {
    let left = factor();
    for (;;) {
      if (literal("*")) {
        left = { op: "multiply", args: [left, factor()] };
      } else if (literal("/")) {
        left = { op: "divide", args: [left, factor()] };
      } else {
        return left;
      }
    }
  };
  const factor = () => {
    skip();
    const name = FUNCTIONS.find((word) => text.startsWith(word, at));
    if (name) {
      at += name.length;
      const op = name.slice(0, -1);
      const args = [];
      switch (op) {
        case "round":
          args.push(expression());
          expect(",");
          args.push({ text: need(NUMBER, "a number") });
          break;
        case "number":
          args.push(expression(), null, null);
          if (literal(",")) {
            args[1] = { text: needString() };
            if (literal(",")) {
              args[2] = { text: needString() };
            }
          }
          break;
        case "metric_length":
          args.push(expression());
          expect(",");
          args.push({ text: need(NUMBER, "a number") });
          expect(",");
          args.push({ text: need(NUMBER, "a number") });
          break;
        case "imperial_length":
          args.push(expression());
          expect(",");
          args.push({ text: need(NUMBER, "a number") }, null, null, null);
          if (literal(",")) {
            args[2] = { text: needString() };
            expect(",");
            args[3] = { text: needString() };
            if (literal(",")) {
              args[4] = { boolean: /^t/i.test(need(BOOLEAN, "true or false")) };
            }
          }
          break;
        case "concat":
          args.push(expression());
          while (literal(",")) {
            args.push(expression());
          }
          break;
        case "substr":
          args.push(expression());
          expect(",");
          args.push({ text: need(SIGNED_INT, "a whole number") }, null);
          if (literal(",")) {
            args[2] = { text: need(SIGNED_INT, "a whole number") };
          }
          break;
        case "join":
          args.push({ text: needString() });
          expect(",");
          args.push(expression());
          break;
        default:
          args.push(expression());
      }
      expect(")");
      return { op, args };
    }
    if (literal("{{")) {
      const path = need(/[^}]+/y, "a path");
      expect("}}");
      return { variable: path.trim() };
    }
    const quoted = string();
    if (quoted !== null) {
      return { text: quoted };
    }
    const number = take(SIGNED_NUMBER);
    if (number !== null) {
      return { text: number };
    }
    if (literal("(")) {
      const inner = expression();
      expect(")");
      return inner;
    }
    fail(`nothing to read at ${at}`);
    return null;
  };
  const needString = () => {
    const found = string();
    if (found === null) {
      fail(`expected a text in quotes at ${at}`);
    }
    return found;
  };

  const tree = expression();
  skip();
  if (at !== text.length) {
    fail(`more than one expression: ${text.slice(at, at + 20)}`);
  }
  return tree;
}

/** A text's characters, as Python's str holds them (code points). */
const chars = (value) => Array.from(pyStr(value));
const byCodePoint = (a, b) => {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] !== y[i]) {
      return x[i].codePointAt(0) - y[i].codePointAt(0);
    }
  }
  return x.length - y.length;
};
const asList = (value) => (Array.isArray(value) ? value : typeof value === "string" ? Array.from(value) : fail(`${pyRepr(value)} is not iterable`));

/** Python's str.title(): a letter after one is small, any other letter a capital. */
function title(text) {
  let out = "";
  let previous = false;
  for (const ch of text) {
    const upper = ch.toUpperCase();
    const lower = ch.toLowerCase();
    const cased = upper !== lower || ch !== lower || ch !== upper;
    if (cased) {
      out += previous ? lower : upper;
      previous = true;
    } else {
      out += ch;
      previous = false;
    }
  }
  return out;
}

/** Python's s[a:b] of code points. */
function slice(text, from, to) {
  const all = Array.from(text);
  const at = (n, fallback) => {
    if (n === null) {
      return fallback;
    }
    const i = Number(n);
    return i < 0 ? Math.max(0, all.length + i) : Math.min(i, all.length);
  };
  return all.slice(at(from, 0), at(to, all.length)).join("");
}

/** The tree's value, as FormatTransformer gives it without an element: texts, None (null), lists of texts. */
function evaluate(node) {
  if ("text" in node) {
    return node.text;
  }
  if ("variable" in node) {
    // No element to read a path of: None.
    return null;
  }
  if ("boolean" in node) {
    return node.boolean;
  }
  const values = node.args.map((arg) => (arg === null ? null : evaluate(arg)));
  const [a, b, c] = values;
  switch (node.op) {
    case "add": {
      let x;
      let y;
      try {
        x = term(a);
        y = term(b);
      } catch (error) {
        if (error instanceof PyError) {
          return pyStr(a) + pyStr(b);
        }
        throw error;
      }
      return arithmetic(x + y);
    }
    case "subtract":
      return arithmetic(term(a) - term(b));
    case "multiply":
      return arithmetic(term(a) * term(b));
    case "divide": {
      const x = term(a);
      const y = term(b, 1);
      return y === 0 ? "inf" : arithmetic(x / y);
    }
    case "round":
      if (Array.isArray(a)) {
        fail("Decimal() of a list");
      }
      return roundDecimal(a === "None" || a === null || a === "" ? "0" : a, b);
    case "number": {
      let number = a;
      if (typeof a === "string") {
        number = a.includes(".") ? pyFloat(a) : pyInt(a);
      }
      const plain = typeof number === "number" ? pyFloatRepr(number) : pyStr(number);
      if (c) {
        if (typeof number !== "number" && typeof number !== "bigint") {
          fail("format spec ',' for a value that is no number");
        }
        return withCommas(number).replaceAll(".", "*").replaceAll(",", c).replaceAll("*", b ?? "None");
      }
      if (b) {
        return plain.replaceAll(".", b);
      }
      if (typeof number !== "number" && typeof number !== "bigint") {
        fail("format spec ',' for a value that is no number");
      }
      return withCommas(number);
    }
    case "int":
      return truncate(term(a === "" ? null : a)).toString();
    case "metric_length": {
      const value = pyFloat(a ?? fail("float(None)"));
      const precision = pyFloat(b);
      const places = Number(pyInt(c));
      if (precision === 0) {
        fail("float division by zero");
      }
      return pyFixed(roundHalfEven(value / precision) * precision, places);
    }
    case "imperial_length": {
      const given = values.filter((v) => v !== null);
      let value;
      let precision;
      let suppress = true;
      let inputUnit = "foot";
      let outputUnit = "foot";
      if (given.length === 2) {
        [value, precision] = given;
      } else if (given.length === 3) {
        [value, precision, suppress] = given;
      } else if (given.length === 4) {
        [value, precision, inputUnit, outputUnit] = given;
        inputUnit = inputUnit === "inch" ? "inch" : "foot";
        outputUnit = outputUnit === "inch" ? "inch" : "foot";
      } else if (given.length === 5) {
        [value, precision, inputUnit, outputUnit, suppress] = given;
        inputUnit = inputUnit === "inch" ? "inch" : "foot";
        outputUnit = outputUnit === "inch" ? "inch" : "foot";
      } else {
        fail("imperial_length: not enough values");
      }
      return imperial(pyFloat(value), Number(pyInt(precision)), Boolean(suppress), inputUnit, outputUnit);
    }
    case "lower":
      return pyStr(a).toLowerCase();
    case "upper":
      return pyStr(a).toUpperCase();
    case "title":
      return title(pyStr(a));
    case "concat":
      return values.map(pyStr).join("");
    case "substr":
      return slice(pyStr(a), pyInt(b), c === null ? null : pyInt(c));
    case "sort":
      return [...asList(a)].sort((x, y) => {
        if (typeof x !== "string" || typeof y !== "string") {
          fail("sort of values that are not all texts");
        }
        return byCodePoint(x, y);
      });
    case "reverse":
      return [...asList(a)].reverse();
    case "join":
      return asList(b).map((part) => (typeof part === "string" ? part : fail("join of a value that is no text"))).join(a);
    default:
      fail(`unknown function ${node.op}`);
      return null;
  }
}

/**
 * `ifcopenshell.util.selector.format(text)`, without an element: what it gives
 * back, a text or null (None). Throws (a PyError) where Python raises.
 */
export function formatText(text) {
  const value = evaluate(parseFormat(text));
  if (Array.isArray(value)) {
    return value.map((part) => (typeof part === "string" ? part : fail("join of a value that is no text"))).join(", ");
  }
  return value;
}

// ---------------------------------------------------------------- a column's format

/** The pipeline's own format: the value times a factor, to so many decimals. tools/table_from_mall.py SCALE. */
const SCALE = /^\s*scale\(\s*\{\{value\}\}\s*,\s*([^,()]+?)\s*,\s*([0-9]+)\s*\)\s*$/;

/** A number without the noise of how it is stored: twelve digits, as every number of the table has. */
const tidy = (number) => (Number.isInteger(number) || !Number.isFinite(number) ? number : Number(number.toPrecision(12)));

/** A cell as the text it is put into a format as: a number as JavaScript prints it, which is how the table writes one. */
const cellText = (value) => (typeof value === "number" ? String(value) : String(value ?? ""));

/**
 * What row 6 makes of a column's values: `{ kind, apply(value) }`, or null
 * where it says nothing (empty, `{{value}}` alone, or no `{{value}}` in it).
 * `kind`: "scale", "ifccsv" (IfcOpenShell's format language) or "text" (the
 * value put into the text). `apply` gives a number for "scale", else text; an
 * empty cell is never formatted. Throws for a `scale` whose factor is no number,
 * as the script refuses such a mall.
 */
export function formatterOf(form) {
  // As the mall is read: a cell's text without the white space around it.
  const text = String(form ?? "").trim();
  if (!text || text === "{{value}}" || !text.includes("{{value}}")) {
    return null;
  }
  const scale = SCALE.exec(text);
  if (scale) {
    let factor;
    try {
      factor = pyFloat(scale[1]);
    } catch {
      throw new Error(`the format ${text} scales by ${scale[1]}, which is no number`);
    }
    const places = Number(scale[2]);
    return { kind: "scale", apply: (value) => (typeof value === "number" ? tidy(pyRound(value * factor, places)) : value) };
  }
  // Whether the language reads it at all, with a value put in: what it is not is step 3 for every value.
  const into = (value) => text.replaceAll("{{value}}", `"${cellText(value).replace(/"/g, '\\"')}"`);
  let readable = true;
  try {
    parseFormat(into(""));
  } catch {
    readable = false;
  }
  const plain = (value) => text.replaceAll("{{value}}", cellText(value));
  if (!readable) {
    return { kind: "text", apply: plain };
  }
  return {
    kind: "ifccsv",
    apply(value) {
      try {
        const made = formatText(into(value));
        return made === null ? "None" : made;
      } catch {
        // Not the language for this value (a text where a number was wanted): the value where it is asked for,
        // as the script does whatever IfcOpenShell raised.
        return plain(value);
      }
    },
  };
}

/** Each column's formatter, by its key, of `formats` (key -> text); those that say nothing are left out. */
export function formattersOf(formats = {}) {
  const out = new Map();
  for (const [key, text] of Object.entries(formats ?? {})) {
    const made = formatterOf(text);
    if (made) {
      out.set(key, made);
    }
  }
  return out;
}

/** The formats offered in the table's gear, each a format a person can start from. */
export const FORMAT_PRESETS = [
  { text: "scale({{value}}, 0.001, 2)", sv: "mm till m, två decimaler", en: "mm to m, two decimals" },
  { text: "scale({{value}}, 1, 1)", sv: "en decimal", en: "one decimal" },
  { text: "round({{value}}, 0.01)", sv: "avrundat till 0,01 (IfcCSV)", en: "rounded to 0.01 (IfcCSV)" },
  { text: "number({{value}}, \",\", \" \")", sv: "tal med decimalkomma och mellanrum", en: "number with a decimal comma and spaces" },
  { text: "metric_length({{value}}, 0.001, 3)", sv: "längd, tre decimaler (IfcCSV)", en: "length, three decimals (IfcCSV)" },
  { text: "upper({{value}})", sv: "VERSALER", en: "CAPITALS" },
  { text: "lower({{value}})", sv: "gemener", en: "lower case" },
  { text: "title({{value}})", sv: "Stor Bokstav Först", en: "Title Case" },
  { text: "concat({{value}}, \" m²\")", sv: "med en enhet efter", en: "with a unit after" },
];
