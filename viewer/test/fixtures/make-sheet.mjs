/**
 * Writes test/fixtures/canary-sheet.pdf: a hand-made sheet marked the way
 * Revit's PDF export marks one, for the canary's walls. Run it again only to
 * change the fixture: `node test/fixtures/make-sheet.mjs`.
 *
 * One page, 600 x 400 pt, one view region (id 500) cropped to 50..550 x 50..350.
 * In it: Wall A (ElementId 1001) as a filled rectangle with a hole, Wall B
 * (1002) as a stroked line only, and the slab (1003) as a mark that draws
 * nothing - an element the sheet names but does not draw.
 */

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const content = [
  "/ViewRegion500-0 <</MCID 0>> BDC",
  "q 50 50 500 300 re W n",
  "/Element1001 BMC 0.5 g 100 100 200 40 re 120 110 20 20 re f* EMC",
  "/Element1002 BMC 0 G 2 w 100 200 m 300 200 l S EMC",
  "/Element1003 BMC EMC",
  "Q",
  "EMC",
].join("\n");

const objects = [
  "<< /Type /Catalog /Pages 2 0 R >>",
  "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 400] /Contents 4 0 R /Resources << >> >>",
  `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
];
let pdf = "%PDF-1.4\n";
const offsets = [];
objects.forEach((body, index) => {
  offsets.push(pdf.length);
  pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
});
const xref = pdf.length;
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

const out = join(dirname(fileURLToPath(import.meta.url)), "canary-sheet.pdf");
writeFileSync(out, pdf, "latin1");
console.log(out);
