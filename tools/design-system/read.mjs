/**
 * Reads CSS, JavaScript and XAML just far enough to count what is in them. JavaScript goes through TypeScript's
 * parser, which the viewer already has (viewer/node_modules); nothing is added to its package.json.
 */

import { createRequire } from "node:module";

export const ts = createRequire(new URL("../../viewer/package.json", import.meta.url))("typescript");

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

/**
 * JavaScript without its comments, its string pieces and its markup:
 * `{ code, strings: [{ text, line }], templates: [{ text, line }], tree, line }`. A template's text has `${}` where a value goes in.
 */
export function readJs(source) {
  const tree = ts.createSourceFile("a.js", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const line = lineAt(source);
  const strings = [];
  const templates = [];
  let code = "";
  const visit = (node) => {
    // A doc comment is a node of its own, and the comment before its owner too: read once, as the latter.
    if (ts.isJSDoc(node)) {
      return;
    }
    if (ts.isTemplateExpression(node)) {
      const text = [node.head, ...node.templateSpans.map((s) => s.literal)].map((p) => source.slice(p.getStart() + 1, p.end - (p.kind === ts.SyntaxKind.TemplateTail ? 1 : 2)));
      templates.push({ text: text.join("${}"), line: line(node.getStart()) });
    }
    const children = node.getChildren();
    if (children.length > 0) {
      children.forEach(visit);
      return;
    }
    const from = node.getStart();
    code += blank(source.slice(node.pos, from)) + source.slice(from, node.end);
    const k = ts.SyntaxKind;
    if ([k.StringLiteral, k.NoSubstitutionTemplateLiteral, k.TemplateHead, k.TemplateMiddle, k.TemplateTail].includes(node.kind)) {
      const cut = node.kind === k.TemplateHead || node.kind === k.TemplateMiddle ? 2 : 1;
      strings.push({ text: source.slice(from + 1, node.end - cut), line: line(from) });
      if (node.kind === k.StringLiteral || node.kind === k.NoSubstitutionTemplateLiteral) {
        templates.push({ text: source.slice(from + 1, node.end - 1), line: line(from) });
      }
    }
  };
  visit(tree);
  return { code, strings, templates, tree, line };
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
