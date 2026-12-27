// Minimal reader for 16-bit PCM WAV files (the voice clips of voice.ps1), whatever their header layout,
// sample rate or channel count.
const fs = require("fs");

/** { rate, channels, seconds, sample(i) } where sample(i) is the i-th sample of the first channel. */
function readWav(file) {
  const b = fs.readFileSync(file);
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") throw new Error(`${file}: not a WAV file`);
  let o = 12, fmt = null, data = null;
  while (o + 8 <= b.length) {
    const id = b.toString("ascii", o, o + 4), size = b.readUInt32LE(o + 4);
    if (id === "fmt ") fmt = { channels: b.readUInt16LE(o + 10), rate: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22) };
    if (id === "data") data = { start: o + 8, size: Math.min(size, b.length - o - 8) };
    o += 8 + size + (size % 2);
  }
  if (!fmt || !data) throw new Error(`${file}: no fmt or data chunk`);
  if (fmt.bits !== 16) throw new Error(`${file}: ${fmt.bits}-bit audio, expected 16-bit`);
  const frameBytes = 2 * fmt.channels;
  const n = Math.floor(data.size / frameBytes);
  return { rate: fmt.rate, channels: fmt.channels, frames: n, seconds: n / fmt.rate, sample: (i) => b.readInt16LE(data.start + i * frameBytes) };
}

/** Where the speech starts and how long it lasts (the speech engine adds silence around it). */
function speech(file, pad = 0.06) {
  const w = readWav(file);
  let max = 0;
  for (let i = 0; i < w.frames; i++) max = Math.max(max, Math.abs(w.sample(i)));
  const thr = max * 0.02; // about -34 dB below the peak
  let a = 0, z = w.frames - 1;
  while (a < w.frames && Math.abs(w.sample(a)) < thr) a++;
  while (z > a && Math.abs(w.sample(z)) < thr) z--;
  return { lead: Math.max(0, a / w.rate - pad), len: Math.min(w.seconds, (z - a) / w.rate + 2 * pad), seconds: w.seconds };
}

module.exports = { readWav, speech };
