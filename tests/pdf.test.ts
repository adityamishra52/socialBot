import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PDFDocument, PDFName } from "pdf-lib";
import { buildPdf, needsBrowserPdf } from "../src/client/lib/exportPdf.js";

const font = (file: string) => new Uint8Array(readFileSync(`node_modules/@expo-google-fonts/tinos/${file}/Tinos_${file}.ttf`));
const fonts = { r: font("400Regular"), i: font("400Regular_Italic"), b: font("700Bold"), bi: font("700Bold_Italic") };
const long = (n: number) => Array.from({ length: n }, (_, i) => `Sentence ${i + 1} explains how the cost of building infrastructure was mistaken for its value [R1].`).join(" ");

const project = {
  mode: "book", references: [{ id: "R1", kind: "article", title: "Capex & returns", authors: [{ family: "Smith", given: "A" }], journal: "J Fin", year: "2021" }],
  figures: [],
  options: {
    style: "apa", authors: "A. Kumar", publisher: "Example Press", year: "2026", dedication: "For my *teachers*",
    layout: { page_size: "6x9", margin_top: 20, margin_bottom: 20, margin_inside: 22, margin_outside: 16, gutter: 0, mirror_margins: true, page_number_start: 1,
      page_number_position: "bottom-outside", front_matter_roman: true, font: "Times New Roman", font_size: 11, line_spacing: 1.4, paragraph_indent: true,
      chapter_start: "odd-page", running_headers: true, title_page: true, copyright_page: true, toc: true, justify: true },
  },
  draft: {
    title: "The Silicon Correction", subtitle: "After the Bust", preface: "Why this book exists.",
    chapters: [
      { number: 1, title: "The Leveraged Capex Illusion", key_points: ["Cost is not value"], sections: [
        { heading: "Capital and sand", level: 1, paragraphs: [long(60), "A second paragraph with *Homo sapiens* in italics.", long(25)] },
      ] },
      { number: 2, title: "Governance After the Boom", sections: [{ heading: "Rules", level: 1, paragraphs: [long(8)] }] },
    ],
    glossary: [{ term: "Capex", definition: "Capital expenditure." }],
  },
};

async function textOf(data: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await pdfjs.getDocument({ data: data.slice(), useSystemFonts: false, disableFontFace: true } as any).promise;
  const pages: { text: string; x: number; y: number; size: number }[][] = [];
  for (let n = 1; n <= pdf.numPages; n += 1) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    pages.push(content.items.map((item: any) => ({ text: item.str, x: item.transform[4], y: item.transform[5], size: Math.hypot(item.transform[0], item.transform[1]) })).filter((i: any) => i.text.trim()));
  }
  return pages;
}

describe("book PDF", () => {
  it("typesets the book within the margins, with contents, numbers and bookmarks", async () => {
    const built = await buildPdf(project, { fonts, now: new Date("2026-11-15T10:00:00Z") });
    expect(built.warnings).toEqual([]);
    const doc = await PDFDocument.load(built.data);
    expect(doc.getTitle()).toBe("The Silicon Correction");
    expect(doc.getAuthor()).toBe("A. Kumar");
    const [w, h] = [doc.getPage(0).getWidth(), doc.getPage(0).getHeight()];
    expect(Math.round(w)).toBe(432); // exactly 6 in
    expect(Math.round(h)).toBe(648); // exactly 9 in
    expect(doc.catalog.get(PDFName.of("Outlines"))).toBeTruthy();

    const pages = await textOf(built.data);
    const all = pages.map((p) => p.map((i) => i.text).join(" ")).join("\n");
    expect(all).toContain("The Silicon Correction");
    expect(all).toContain("Contents");
    expect(all).toContain("Chapter 1: The Leveraged Capex Illusion");
    expect(all).toContain("Homo sapiens");
    expect(all).toContain("(Smith, 2021)");
    expect(all).not.toContain("[R1]");
    expect(all).toContain("Sentence 60 explains");

    // Body text stays between the margins; only the 9 pt header and page number sit in them.
    const mm = 72 / 25.4;
    for (const [n, items] of pages.entries()) {
      for (const item of items.filter((i) => i.size > 9.5)) {
        expect([n + 1, item.text, item.y >= 20 * mm - 4]).toEqual([n + 1, item.text, true]);
        expect([n + 1, item.text, item.y <= h - 20 * mm]).toEqual([n + 1, item.text, true]);
        expect([n + 1, item.text, item.x >= 15 * mm && item.x <= w - 15 * mm]).toEqual([n + 1, item.text, true]);
      }
    }
    // Chapter 1 starts on a right-hand (odd) page; the contents give its page number.
    const chapterPage = pages.findIndex((p) => p.some((i) => i.text.includes("The Leveraged Capex Illusion")) && !p.some((i) => i.text.includes("Contents")));
    expect(chapterPage % 2).toBe(0);
    const tocPage = pages.find((p) => p.some((i) => i.text === "Contents"))!;
    expect(tocPage.some((i) => i.text === "1")).toBe(true);
    // Front matter has roman numbers; the main text starts at 1.
    expect(pages.flat().some((i) => i.size < 9.5 && /^(i|ii|iii|iv|v|vi)$/.test(i.text))).toBe(true);
  });

  it("prints a reference with a parallel title in Japanese without question marks", async () => {
    const hasebe = { id: "R1", kind: "preprint", year: "2026", journal: "Zenodo", authors: [{ family: "Hasebe(長谷部)", given: "Y." }], title: "The End of AI Free-Riding (無償のAIフリーライドの終焉)" };
    const built = await buildPdf({ ...project, references: [hasebe] }, { fonts });
    expect(built.warnings.filter((w: string) => /show as "\?"/.test(w))).toEqual([]);
    const text = (await textOf(built.data)).flat().map((i) => i.text).join(" ");
    expect(text).toContain("Hasebe, 2026");
    expect(text).not.toContain("?");
  });

  it("sets a screenplay's cues and dialogue indented, and keeps a poem's lines", async () => {
    const script = {
      ...project, references: [],
      options: { ...project.options, book_type: "screenplay", layout: { ...project.options.layout, toc: false, title_page: false, copyright_page: false } },
      draft: { title: "Night Train", chapters: [
        { number: 1, title: "Departure", sections: [{ heading: "INT. TRAIN - NIGHT", level: 1, paragraphs: ["Rain streaks the window.", "MIRA\n(quietly)\nWe're moving.", "CUT TO:"] }] },
      ] },
    };
    const pages = (await textOf((await buildPdf(script, { fonts })).data)).flat();
    const x = (text: string) => pages.find((p) => p.text.includes(text))!.x;
    expect(x("MIRA")).toBeGreaterThan(x("We're moving.") + 20);
    expect(x("We're moving.")).toBeGreaterThan(x("Rain streaks") + 20);
    expect(x("CUT TO:")).toBeGreaterThan(x("We're moving."));

    const poems = { ...script, options: { ...script.options, book_type: "poetry" },
      draft: { title: "Rain", chapters: [{ number: 1, title: "Monsoon", sections: [{ heading: "First Rain", level: 1, paragraphs: ["the clouds arrive\nlike letters from home"] }] }] } };
    const lines = (await textOf((await buildPdf(poems, { fonts })).data)).flat();
    const a = lines.find((p) => p.text.includes("the clouds arrive"))!;
    const b = lines.find((p) => p.text.includes("like letters from home"))!;
    expect(a.y).toBeGreaterThan(b.y); // two lines, not one run-on line
  });

  it("makes a manuscript's PDF with its title, authors, details and ruled tables", async () => {
    const manuscript = {
      mode: "manuscript", figures: [],
      references: [{ id: "R1", kind: "article", title: "Fees and access", authors: [{ family: "Rao", given: "P" }], journal: "J Ed", year: "2022" }],
      options: { style: "vancouver", authors: "P. Sharma, K. Iyer", affiliation: "Department of Education, Example University",
        layout: { page_size: "a4", margin_top: 25, margin_bottom: 25, margin_inside: 25, margin_outside: 25, gutter: 0, font: "Times New Roman", font_size: 11, line_spacing: 1.5,
          page_number_position: "bottom-center", page_number_start: 1 } },
      draft: {
        title: "School Fees and Attendance in Rural Schools", keywords: ["fees", "attendance"],
        abstract: [{ heading: "Background", text: "Fees may keep children out of school." }],
        sections: [{ heading: "Results", level: 1, paragraphs: ["Attendance rose after fees were waived (Table 1), as earlier work found [R1]."] }],
        tables: [{ caption: "Attendance by district", columns: ["District", "Before (%)", "After (%)"],
          rows: Array.from({ length: 60 }, (_, i) => [`District ${i + 1}`, String(60 + (i % 9)), String(70 + (i % 7))]), note: "Values are rounded." }],
      },
    };
    const built = await buildPdf(manuscript, { fonts });
    expect(built.warnings).toEqual([]);
    const pages = await textOf(built.data);
    const all = pages.map((p) => p.map((i) => i.text).join(" ")).join("\n");
    for (const text of ["School Fees and Attendance in Rural Schools", "P. Sharma, K. Iyer", "Department of Education", "Keywords: fees; attendance",
      "Table 1.", "Attendance by district", "District 60", "Values are rounded.", "References"]) expect(all).toContain(text);
    expect(all).toContain("[1]");
    // The table runs onto a second page and repeats its header there.
    const withRows = pages.filter((p) => p.some((i) => /^District \d+$/.test(i.text)));
    expect(withRows.length).toBeGreaterThan(1);
    for (const page of withRows) expect(page.some((i) => i.text === "Before (%)")).toBe(true);
    // Cells sit in their columns: "After (%)" values right of "Before (%)" values.
    const row = pages.flat().filter((i) => i.y === pages.flat().find((j) => j.text === "District 5")!.y);
    expect(row.map((i) => i.text)).toEqual(["District 5", "64", "74"]);
    expect(row[0].x).toBeLessThan(row[1].x);
  });

  it("knows which scripts need the browser's PDF", () => {
    expect(needsBrowserPdf("The AI boom")).toBe(false);
    expect(needsBrowserPdf("छठ पूजा")).toBe(true);
  });
});
