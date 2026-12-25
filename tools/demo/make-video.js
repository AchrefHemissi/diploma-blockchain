// Assembles the screencast frames of record.js into an MP4 (H.264), each frame shown for its real duration,
// except inside blockchain waits (confirmations), which are shortened to 1 s per screen.
//   node tools/demo/make-video.js <outdir> <video.mp4>
// ffmpeg: FFMPEG=<path>, or "ffmpeg" on the PATH (for example from `npm install ffmpeg-static` elsewhere).
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const ffmpeg = process.env.FFMPEG || "ffmpeg";

const [dir, video] = process.argv.slice(2).map((p) => path.resolve(p));
const { frames, waits, end } = JSON.parse(fs.readFileSync(path.join(dir, "frames.json"), "utf8"));
const inWait = (a, b) => waits.some(([s, e]) => a < e && b > s);
const MAX_WAIT_FRAME = 1.0;

let total = 0, cut = 0;
const lines = [];
frames.forEach((f, i) => {
  const next = i + 1 < frames.length ? frames[i + 1].t : end;
  let d = Math.max(0.04, next - f.t);
  if (inWait(f.t, next) && d > MAX_WAIT_FRAME) { cut += d - MAX_WAIT_FRAME; d = MAX_WAIT_FRAME; }
  total += d;
  lines.push(`file '${path.join(dir, f.file).replace(/\\/g, "/")}'`, `duration ${d.toFixed(3)}`);
});
lines.push(`file '${path.join(dir, frames[frames.length - 1].file).replace(/\\/g, "/")}'`);
const list = path.join(dir, "concat.txt");
fs.writeFileSync(list, lines.join("\n") + "\n");
execFileSync(ffmpeg, ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list,
  "-vf", "scale=1280:800:force_original_aspect_ratio=decrease,pad=1280:800:(ow-iw)/2:(oh-ih)/2:color=white,format=yuv420p",
  "-r", "25", "-c:v", "libx264", "-preset", "medium", "-crf", "24", "-movflags", "+faststart", video], { stdio: "inherit" });
console.log(`${frames.length} frames, ${total.toFixed(1)} s of video (${cut.toFixed(1)} s of waiting cut) -> ${video} (${(fs.statSync(video).size / 1e6).toFixed(1)} MB)`);
