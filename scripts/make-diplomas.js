// Generates the fictitious diploma PDFs (GUIDE §2): the class of 12 in samples/diplomas/ (issued as one
// Merkle batch) and one late graduate in samples/late-graduate/ (issued individually, after the class).
// Invented names and numbers, no logo, no signature, and "FICTITIOUS - SPECIMEN" on every page.
//   node scripts/make-diplomas.js
// It never overwrites a PDF: an existing file is kept as it is and only missing files are written. A
// different PDF would have a different SHA-256, and every hash and proof built from it would stop matching.
const fs = require("fs");
const path = require("path");
const { PDFDocument, StandardFonts, rgb, degrees } = require("pdf-lib");

const SAMPLES = path.join(__dirname, "..", "samples");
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

// A graduate of the September resit session, after the class was issued: issued individually.
const LATE = [["Yanis Corlette", "04/04/2003", "Passable"]];

const fileName = (i) => `diploma-${String(i + 1).padStart(2, "0")}.pdf`;

async function makeDiploma([name, born, grade], i, issuedOn = "30/06/2026") {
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
  center(`Fait le ${issuedOn}`, height - 400, 12);
  center("Document fictif généré pour un projet universitaire. Aucune valeur légale.", 56, 10, regular, red);

  return doc.save();
}

const GROUPS = [
  { dir: "diplomas", students: STUDENTS, first: 0, issuedOn: "30/06/2026" },
  { dir: "late-graduate", students: LATE, first: STUDENTS.length, issuedOn: "15/09/2026" },
];

async function main() {
  for (const g of GROUPS) {
    const out = path.join(SAMPLES, g.dir);
    fs.mkdirSync(out, { recursive: true });
    for (const [k, student] of g.students.entries()) {
      const i = g.first + k;
      const rel = `samples/${g.dir}/${fileName(i)}`;
      if (fs.existsSync(path.join(out, fileName(i)))) {
        console.log(`${rel}  kept (never overwritten)`);
        continue;
      }
      const bytes = await makeDiploma(student, i, g.issuedOn);
      fs.writeFileSync(path.join(out, fileName(i)), bytes, { flag: "wx" }); // wx: never overwrite
      console.log(`${rel}  ${student[0]}`);
    }
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
