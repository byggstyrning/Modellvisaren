/** Reads CSS, JavaScript and XAML just far enough to count what is in them. No dependencies. */

const lineAt = (text) => {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") {
      starts.push(i + 1);
    }
  }
  return (offset) => {
    let [low, high] = [0, starts.length - 1];
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= offset) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    return low + 1;
  };
};

/** A comment as blanks: the same length and lines, nothing in it. */
const blank = (text) => text.replace(/[^\n]/g, " ");

/** Splits at `separator` outside brackets and quotes. */
export function splitTop(text, separator) {
  const out = [];
  let depth = 0;
  let quote = "";
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      quote = c === quote ? "" : quote;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === "(" || c === "[") {
      depth++;
    } else if (c === ")" || c === "]") {
      depth--;
    } else if (c === separator && depth === 0) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out;
}

/** The rules of a stylesheet: `[{ selector, at, line, declarations: [{ property, value, line }] }]`, `at` the at-rule around it. */
export function readCss(source) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, blank);
  const line = lineAt(text);
  const rules = [];
  const walk = (from, to, at) => {
    let i = from;
    while (i < to) {
      const open = text.indexOf("{", i);
      if (open < 0 || open >= to) {
        return;
      }
      let depth = 1;
      let close = open + 1;
      while (depth > 0 && close < to) {
        depth += text[close] === "{" ? 1 : text[close] === "}" ? -1 : 0;
        close++;
      }
      const raw = text.slice(i, open);
      const head = raw.trim().replace(/\s+/g, " ");
      const start = i + raw.length - raw.trimStart().length;
      if (head.startsWith("@")) {
        walk(open + 1, close - 1, head);
      } else {
        const declarations = [];
        let offset = open + 1;
        for (const part of splitTop(text.slice(open + 1, close - 1), ";")) {
          const colon = part.indexOf(":");
          if (colon > 0) {
            declarations.push({
              property: part.slice(0, colon).trim(),
              value: part.slice(colon + 1).trim().replace(/\s+/g, " "),
              line: line(offset + part.length - part.trimStart().length),
            });
          }
          offset += part.length + 1;
        }
        rules.push({ selector: head, at, line: line(start), declarations });
      }
      i = close;
    }
  };
  walk(0, text.length, "");
  return rules;
}

/** JavaScript without its comments, and its string pieces: `{ code, strings: [{ text, line }] }`. */
export function readJs(source) {
  const line = lineAt(source);
  const strings = [];
  let code = "";
  /** Template literals we are inside of, by the brace depth their `${` opened at. */
  const templates = [];
  let depth = 0;
  let i = 0;
  const takeString = (end) => {
    const from = i;
    i++;
    while (i < source.length && source[i] !== end && !(end === "`" && source.startsWith("${", i))) {
      i += source[i] === "\\" ? 2 : 1;
    }
    strings.push({ text: source.slice(from + 1, i), line: line(from) });
    if (end === "`" && source.startsWith("${", i)) {
      templates.push(depth++);
      i += 2;
    } else {
      i++;
    }
    code += source.slice(from, i);
  };
  while (i < source.length) {
    const c = source[i];
    if (source.startsWith("//", i) || source.startsWith("/*", i)) {
      const end = source[i + 1] === "/" ? source.indexOf("\n", i) : source.indexOf("*/", i) + 2;
      const to = end < i ? source.length : end;
      code += blank(source.slice(i, to));
      i = to;
    } else if (c === '"' || c === "'" || c === "`") {
      takeString(c);
    } else if (c === "/" && /(?:^|[(,=:[!&|?{};+\n]|=>|\breturn)\s*$/.test(code.slice(-12))) {
      // A regular expression: skipped whole, so a quote in it opens no string.
      const from = i++;
      for (let set = false; i < source.length && (set || source[i] !== "/"); i++) {
        if (source[i] === "\\") {
          i++;
        } else if (source[i] === "[") {
          set = true;
        } else if (source[i] === "]") {
          set = false;
        }
      }
      code += source.slice(from, ++i);
    } else if (c === "}" && templates.at(-1) === depth - 1) {
      templates.pop();
      depth--;
      takeString("`");
    } else {
      depth += c === "{" ? 1 : c === "}" ? -1 : 0;
      code += c;
      i++;
    }
  }
  return { code, strings, line };
}

/** The attributes of a XAML file, comments left out: `[{ name, value, line }]`. */
export function readXaml(source) {
  const text = source.replace(/<!--[\s\S]*?-->/g, blank);
  const line = lineAt(text);
  const out = [];
  for (const m of text.matchAll(/([\w:.]+)="([^"]*)"/g)) {
    out.push({ name: m[1], value: m[2], line: line(m.index) });
  }
  return { attributes: out, text };
}
