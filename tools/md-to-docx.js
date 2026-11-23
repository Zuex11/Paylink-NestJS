// Converts docs/requirements.md into docs/requirements.docx.
// Re-run after every update to the Markdown file:  node tools/md-to-docx.js
// Supports the subset used in requirements.md: headings, tables, bullet lists,
// blockquotes, paragraphs, **bold** and `code`.
const fs = require("fs");
const path = require("path");
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
  HeadingLevel, WidthType, ShadingType, BorderStyle, LevelFormat, AlignmentType,
} = require("docx");

const root = path.resolve(__dirname, "..");
const src = process.argv[2] || path.join(root, "docs", "requirements.md");
const out = process.argv[3] || src.replace(/\.md$/, ".docx");
const lines = fs.readFileSync(src, "utf8").split(/\r?\n/);

const FONT = "Arial";
const PAGE_W = 11906, MARGIN = 1134; // A4, ~2 cm margins
const CONTENT_W = PAGE_W - 2 * MARGIN;

// Inline: **bold** and `code`
function runs(text, opts = {}) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return parts.map((p) => {
    if (p.startsWith("**")) return new TextRun({ text: p.slice(2, -2), bold: true, font: FONT, ...opts });
    if (p.startsWith("`")) return new TextRun({ text: p.slice(1, -1), font: "Consolas", ...opts });
    return new TextRun({ text: p, font: FONT, ...opts });
  });
}

// Table kinds, chosen by the first header cell:
//  "field"    - enriched story card (User Story ID | US-xx): label column + value column, no header row
//  "scenario" - Actor Action | System Response
//  "grid"     - everything else, with a dark header row
function kindOf(header) {
  const h0 = header[0].toLowerCase();
  if (h0 === "user story id") return "field";
  if (h0 === "actor action") return "scenario";
  return "grid";
}

function weightsFor(header) {
  const h = header.map((c) => c.toLowerCase());
  if (kindOf(header) === "field") return [24, 76];
  if (kindOf(header) === "scenario") return [45, 55];
  if (h[1] === "user story") return [10, 62, 12, 16];
  if (h[1] === "quality") return [9, 13, 38, 30, 10];
  if (h[1] === "story") return [7, 14, 79];
  if (h[1] && h[1].startsWith("question")) return [6, 34, 30, 30];
  return header.map(() => 1);
}

// A cell may contain <br> line breaks: each becomes its own paragraph
function cellParagraphs(text, opts) {
  return text.split(/<br\s*\/?>/i).map((part) => new Paragraph({ spacing: { after: 0 }, children: runs(part, opts) }));
}

function table(rows) {
  const header = rows[0];
  const kind = kindOf(header);
  const w = weightsFor(header);
  const total = w.reduce((a, b) => a + b, 0);
  const cols = w.map((x) => Math.floor((CONTENT_W * x) / total));
  cols[cols.length - 1] += CONTENT_W - cols.reduce((a, b) => a + b, 0);
  const border = { style: BorderStyle.SINGLE, size: 4, color: "B0B0B0" };
  const borders = { top: border, bottom: border, left: border, right: border };
  return new Table({
    width: { size: CONTENT_W, type: WidthType.DXA },
    columnWidths: cols,
    rows: rows.map((r, i) => new TableRow({
      tableHeader: kind !== "field" && i === 0,
      children: r.map((cell, j) => {
        let fill, opts = { size: 20 };
        if (kind === "field") {
          fill = j === 0 ? "9CC2E5" : "DEEAF6";
          if (j === 0) opts = { size: 20, bold: true, color: "1F3864" };
        } else if (i === 0) {
          fill = kind === "scenario" ? "2F5496" : "1F3864";
          opts = { size: 20, bold: true, color: "FFFFFF" };
        }
        return new TableCell({
          width: { size: cols[j], type: WidthType.DXA },
          borders,
          shading: fill ? { type: ShadingType.CLEAR, fill, color: "auto" } : undefined,
          margins: { top: 60, bottom: 60, left: 100, right: 100 },
          children: cellParagraphs(cell, opts),
        });
      }),
    })),
  });
}

const body = [];
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (!line.trim()) continue;
  let m;
  if ((m = line.match(/^(#{1,3})\s+(.*)/))) {
    const level = [HeadingLevel.TITLE, HeadingLevel.HEADING_1, HeadingLevel.HEADING_2][m[1].length - 1];
    body.push(new Paragraph({ heading: level, children: runs(m[2]) }));
  } else if (line.startsWith("|")) {
    const rows = [];
    while (i < lines.length && lines[i].startsWith("|")) {
      const cells = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      if (!cells.every((c) => /^:?-+:?$/.test(c))) rows.push(cells);
      i++;
    }
    i--;
    body.push(table(rows));
    body.push(new Paragraph({ children: [] }));
  } else if ((m = line.match(/^\s*-\s+(.*)/))) {
    body.push(new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: runs(m[1]) }));
  } else if ((m = line.match(/^>\s?(.*)/))) {
    body.push(new Paragraph({
      indent: { left: 360 },
      border: { left: { style: BorderStyle.SINGLE, size: 12, color: "1F3864", space: 8 } },
      children: runs(m[1], { italics: true, color: "555555" }),
    }));
  } else {
    body.push(new Paragraph({ children: runs(line) }));
  }
}

const heading = (size, before, after) => ({
  run: { font: FONT, size, bold: true, color: "1F3864" },
  paragraph: { spacing: { before, after }, keepNext: true },
});

const doc = new Document({
  styles: {
    default: { document: { run: { font: FONT, size: 22 }, paragraph: { spacing: { after: 80 } } } },
    paragraphStyles: [
      { id: "Title", name: "Title", basedOn: "Normal", next: "Normal", ...heading(40, 0, 200) },
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, ...heading(30, 320, 140) },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, ...heading(24, 240, 100) },
    ],
  },
  numbering: {
    config: [{
      reference: "bullets",
      levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: 360, hanging: 260 } } } }],
    }],
  },
  sections: [{
    properties: { page: { size: { width: PAGE_W, height: 16838 }, margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN } } },
    children: body,
  }],
});

Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(out, buf);
  console.log("Wrote " + out);
});
