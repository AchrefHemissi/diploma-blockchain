// Generates the 12 fictitious diploma PDFs of samples/diplomas/ (GUIDE §2). Invented names and numbers,
// no logo, no signature, and "FICTITIOUS - SPECIMEN" on every page.
//   node scripts/make-diplomas.js
// It refuses to run if any of the files already exists: a regenerated PDF would have a different
// SHA-256, so every hash and proof built from the committed files would stop matching.
const fs = require("fs");
const path = require("path");
const { PDFDocument, StandardFonts, rgb, degrees } = require("pdf-lib");

const OUT = path.join(__dirname, "..", "samples", "diplomas");
const MARK = "FICTITIOUS - SPECIMEN";
const DATE = new Date("2026-06-30T10:00:00Z"); // fixed metadata dates

// Invented graduates: names, birth dates, student numbers and grades are all made up.
const STUDENTS = [
  ["Lina Vermare", "12/03/2003", "Très bien"],
  ["Karim Ostrel", "28/07/2002", "Bien"],
  ["Sami Dravel", "05/11/2003", "Assez bien"],
  ["Inès Corvan", "19/01/2003", "Bien"],
  ["Youssef Malbrec", "02/09/2002", "Passable"],
  ["Nour Taviel", "23/05/2003", "Très bien"],
  ["Omar Quillet", "14/12/2002", "Assez bien"],
  ["Salma Fenrou", "30/04/2003", "Bien"],
  ["Hédi Brask", "08/08/2002", "Passable"],
  ["Rania Melcor", "17/02/2003", "Très bien"],
  ["Aziz Pelvon", "11/10/2002", "Bien"],
  ["Maya Strand", "26/06/2003", "Assez bien"],
];

const fileName = (i) => `diploma-${String(i + 1).padStart(2, "0")}.pdf`;

async function makeDiploma([name, born, grade], i) {
  const doc = await PDFDocument.create();
  doc.setTitle(`${MARK} - Diplôme fictif ${i + 1}`);
  doc.setAuthor("Université Fictive de Démonstration");
  doc.setSubject("Fictitious diploma for a university project. No legal value.");
  doc.setCreator("diploma-blockchain scripts/make-diplomas.js");
  doc.setProducer("pdf-lib");
  doc.setCreationDate(DATE);
  doc.setModificationDate(DATE);

  const page = doc.addPage([842, 595]); // A4 landscape
  const { width, height } = page.getSize();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.15, 0.3);
  const red = rgb(0.75, 0.1, 0.1);
  const center = (text, y, size, font = regular, color = ink) =>
    page.drawText(text, { x: (width - font.widthOfTextAtSize(text, size)) / 2, y, size, font, color });

  // Watermark, behind the text
  page.drawText(MARK, { x: 120, y: 120, size: 64, font: bold, color: rgb(0.88, 0.88, 0.9), rotate: degrees(25) });
  page.drawRectangle({ x: 24, y: 24, width: width - 48, height: height - 48, borderColor: ink, borderWidth: 2 });

  center(`${MARK} - not a real diploma`, height - 52, 12, bold, red);
  center("Université Fictive de Démonstration", height - 100, 22, bold);
  center("École Supérieure d'Ingénierie Imaginaire", height - 126, 14);
  center("DIPLÔME D'INGÉNIEUR (SPÉCIMEN)", height - 190, 28, bold);
  center("Spécialité : Génie Logiciel", height - 222, 15);
  center("est décerné à", height - 270, 13);
  center(name, height - 306, 26, bold);
  center(`né(e) le ${born}  -  N° d'étudiant : SPEC-2026-${String(i + 1).padStart(4, "0")}`, height - 336, 12);
  center(`Mention : ${grade}  -  Promotion 2026`, height - 360, 13);
  center("Fait le 30/06/2026", height - 400, 12);
  center("Document fictif généré pour un projet universitaire. Aucune valeur légale.", 56, 10, regular, red);

  return doc.save();
}

async function main() {
  const existing = STUDENTS.map((_, i) => fileName(i)).filter((f) => fs.existsSync(path.join(OUT, f)));
  if (existing.length) {
    throw new Error(
      `${existing.length} diploma(s) already exist in samples/diplomas/ (${existing.join(", ")}). ` +
        "Nothing was written: a new PDF would have a new hash. Delete them on purpose first if you really want new ones."
    );
  }
  fs.mkdirSync(OUT, { recursive: true });
  for (const [i, student] of STUDENTS.entries()) {
    const bytes = await makeDiploma(student, i);
    fs.writeFileSync(path.join(OUT, fileName(i)), bytes, { flag: "wx" }); // wx: never overwrite
    console.log(`samples/diplomas/${fileName(i)}  ${student[0]}`);
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
