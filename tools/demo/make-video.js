// Assembles the recording of record.js into an MP4 (1920 x 1080, H.264 + AAC): each screen is shown for
// its real duration, except blockchain waits (confirmations), shortened to 1 s per screen, and the voice
// clips are placed where their step starts. Frame boundaries are rounded on the 25 fps grid cumulatively,
// so the video keeps its exact length and the voice stays in sync.
//   node tools/demo/make-video.js <outdir> <video.mp4>
// ffmpeg: FFMPEG=<path>, or "ffmpeg" on the PATH (for example from `npm install ffmpeg-static` elsewhere).
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const ffmpeg = process.env.FFMPEG || "ffmpeg";

const [dir, video] = process.argv.slice(2).map((p) => path.resolve(p));
const rec = JSON.parse(fs.readFileSync(path.join(dir, "frames.json"), "utf8"));
const { frames, waits = [], marks = [], end } = rec;
const FPS = 25;
const MAX_WAIT_FRAME = 1.0;
const inWait = (a, b) => waits.some(([s, e]) => a < e && b > s);

// Displayed start and duration of each recorded screen.
let t = 0, cut = 0;
const shown = frames.map((f, i) => {
  const next = i + 1 < frames.length ? frames[i + 1].t : end;
  let d = Math.max(0, next - f.t);
  if (inWait(f.t, next) && d > MAX_WAIT_FRAME) { cut += d - MAX_WAIT_FRAME; d = MAX_WAIT_FRAME; }
  const s = { start: t, dur: d };
  t += d;
  return s;
});
const total = t;
const videoTime = (rt) => {
  let i = frames.length - 1;
  while (i > 0 && frames[i].t > rt) i--;
  return shown[i].start + Math.min(Math.max(0, rt - frames[i].t), shown[i].dur);
};

// Concat list on the 25 fps grid.
const grid = (x) => Math.round(x * FPS) / FPS;
const lines = [];
let lastFile = null;
frames.forEach((f, i) => {
  const a = grid(shown[i].start), b = grid(shown[i].start + shown[i].dur);
  if (b - a <= 0) return;
  lines.push(`file '${path.join(dir, f.file).replace(/\\/g, "/")}'`, `duration ${(b - a).toFixed(2)}`);
  lastFile = f.file;
});
lines.push(`file '${path.join(dir, lastFile).replace(/\\/g, "/")}'`);
const list = path.join(dir, "concat.txt");
fs.writeFileSync(list, lines.join("\n") + "\n");

// Voice clips at their place in the video.
const clips = marks.map((m) => ({ ...m, at: videoTime(m.t), file: path.join(rec.voice, `${m.key}.wav`) })).filter((c) => fs.existsSync(c.file));
clips.forEach((c, i) => {
  const len = (fs.statSync(c.file).size - 44) / 48000;
  if (clips[i + 1] && c.at + len > clips[i + 1].at + 0.05) console.warn(`warning: voice ${c.key} overlaps ${clips[i + 1].key}`);
});

const inputs = ["-f", "concat", "-safe", "0", "-i", list];
for (const c of clips) inputs.push("-i", c.file);
const vf = "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=white,format=yuv420p";
const argsV = ["-y", "-loglevel", "error", ...inputs];
if (clips.length) {
  const delays = clips.map((c, i) => `[${i + 1}:a]adelay=${Math.round(c.at * 1000)}:all=1[a${i}]`).join(";");
  // The audio is padded with silence to the exact length of the video (never -shortest with apad: it can run forever).
  const mix = `${clips.map((_, i) => `[a${i}]`).join("")}amix=inputs=${clips.length}:normalize=0:dropout_transition=0,apad=whole_dur=${grid(total).toFixed(2)}[aout]`;
  argsV.push("-filter_complex", `[0:v]${vf}[vout];${delays};${mix}`, "-map", "[vout]", "-map", "[aout]", "-c:a", "aac", "-b:a", "128k");
} else {
  argsV.push("-vf", vf);
}
argsV.push("-t", grid(total).toFixed(2), "-r", String(FPS), "-c:v", "libx264", "-preset", "medium", "-crf", "23", "-movflags", "+faststart", video);
execFileSync(ffmpeg, argsV, { stdio: "inherit" });
console.log(`${frames.length} screens, ${total.toFixed(1)} s of video (${cut.toFixed(1)} s of waiting cut), ${clips.length} voice clips -> ${video} (${(fs.statSync(video).size / 1e6).toFixed(1)} MB)`);
