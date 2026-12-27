// Assembles the recording of record.js into an MP4 (1920 x 1080, H.264 + AAC 48 kHz stereo), as an editor
// would cut it:
//   - the voice clips are trimmed to the speech (the speech engine adds silence) and placed at their step;
//   - dead time is cut: a screen that does not change while nobody speaks lasts at most DEAD_CAP seconds,
//     and a blockchain wait (confirmations) at most WAIT_CAP seconds. The voice is never cut;
//   - a keyframe every 2 s, for smooth seeking in every player.
// Frame boundaries are rounded on the 25 fps grid cumulatively, so the voice stays in sync.
//   node tools/demo/make-video.js <outdir> <video.mp4> [<voice folder>]
// <voice folder>: other clips than those recorded with (same keys), for example another voice; each must
// fit the time of its step.
// ffmpeg: FFMPEG=<path>, or "ffmpeg" on the PATH (for example from `npm install ffmpeg-static` elsewhere).
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { speech } = require("./wav");
const ffmpeg = process.env.FFMPEG || "ffmpeg";

const [dir, video, voiceDir] = process.argv.slice(2).map((p) => path.resolve(p));
const rec = JSON.parse(fs.readFileSync(path.join(dir, "frames.json"), "utf8"));
if (voiceDir) rec.voice = voiceDir;
const { frames, waits = [], marks = [], end } = rec;
const FPS = 25;
const DEAD_CAP = 0.5;  // a still screen with no voice
const WAIT_CAP = 1.2;  // a still screen while the chain confirms (long enough to read "waiting…")

// ---------------------------------------------------------------- the voice clips, trimmed to the speech
const clips = marks
  .map((m) => ({ ...m, file: path.join(rec.voice, `${m.key}.wav`) }))
  .filter((c) => fs.existsSync(c.file))
  .map((c) => { const s = speech(c.file); return { ...c, lead: s.lead, len: s.len, from: c.t + s.lead, to: c.t + s.lead + s.len }; });
const spoken = (a, b) => clips.reduce((x, c) => x + Math.max(0, Math.min(b, c.to) - Math.max(a, c.from)), 0);
const inWait = (a, b) => waits.some(([s, e]) => a < e && b > s);

// ---------------------------------------------------------------- the cut: recording time -> video time
// Each recorded screen [t, next) is split at voice boundaries; spoken parts keep their length, silent parts
// of a still screen are shortened to the cap.
const cuts = [];
// Screens: consecutive recorded frames that look the same (a highlight fading out, a caret) are one still
// screen, judged on a 128 x 72 grayscale thumbnail: a new screen starts when a pixel changes by more than
// SAME_MAX. A moving pointer, a panel or a scroll change pixels a lot more than that.
const SAME_MAX = 20;
function thumbnails() {
  const W = 128, H = 72, cache = path.join(dir, "thumbs.bin");
  if (fs.existsSync(cache) && fs.statSync(cache).size === frames.length * W * H) return { buf: fs.readFileSync(cache), size: W * H };
  const list = path.join(dir, "thumbs.txt");
  fs.writeFileSync(list, frames.map((f) => `file '${path.join(dir, f.file).replace(/\\/g, "/")}'`).join("\n") + "\n");
  const buf = execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-fps_mode", "passthrough",
    "-vf", `scale=${W}:${H},format=gray`, "-f", "rawvideo", "-"], { maxBuffer: 1 << 30 });
  if (buf.length !== frames.length * W * H) throw new Error(`thumbnails: ${buf.length / (W * H)} frames, expected ${frames.length}`);
  fs.writeFileSync(cache, buf);
  return { buf, size: W * H };
}
const th = thumbnails();
const screens = [];
frames.forEach((f, i) => {
  let same = i > 0;
  for (let k = 0; same && k < th.size; k++) if (Math.abs(th.buf[i * th.size + k] - th.buf[(i - 1) * th.size + k]) > SAME_MAX) same = false;
  if (same) screens[screens.length - 1].last = i;
  else screens.push({ first: i, last: i, frame: f });
});

screens.forEach((sc, i) => {
  const f = sc.frame;
  const a = f.t, b = i + 1 < screens.length ? screens[i + 1].frame.t : end;
  const edges = [a, b];
  for (const c of clips) for (const e of [c.from, c.to]) if (e > a && e < b) edges.push(e);
  edges.sort((x, y) => x - y);
  const cap = inWait(a, b) ? WAIT_CAP : DEAD_CAP;
  const parts = [];
  for (let k = 0; k + 1 < edges.length; k++) {
    const s = edges[k], e = edges[k + 1], len = e - s;
    const voiced = spoken(s, e) > len / 2;
    parts.push({ s, e, len, show: voiced ? len : Math.min(len, cap) });
  }
  // several silent parts of the same screen share one cap
  const silent = parts.filter((p) => p.show < p.len || !spoken(p.s, p.e));
  const silentShown = silent.reduce((x, p) => x + p.show, 0);
  if (silentShown > cap) for (const p of silent) p.show *= cap / silentShown;
  cuts.push({ frame: f, parts });
});
let v = 0;
for (const c of cuts) { c.start = v; for (const p of c.parts) { p.v = v; v += p.show; } c.dur = v - c.start; }
const total = v;
const recorded = end - frames[0].t;
const videoTime = (rt) => {
  for (const c of cuts) for (const p of c.parts) if (rt >= p.s && rt < p.e) return p.v + (rt - p.s) * (p.show / p.len || 0);
  return total;
};

// ---------------------------------------------------------------- frames on the 25 fps grid
const grid = (x) => Math.round(x * FPS) / FPS;
const lines = [];
let lastFile = null;
for (const c of cuts) {
  const a = grid(c.start), b = grid(c.start + c.dur);
  if (b - a <= 0) continue;
  lines.push(`file '${path.join(dir, c.frame.file).replace(/\\/g, "/")}'`, `duration ${(b - a).toFixed(2)}`);
  lastFile = c.frame.file;
}
lines.push(`file '${path.join(dir, lastFile).replace(/\\/g, "/")}'`);
const list = path.join(dir, "concat.txt");
fs.writeFileSync(list, lines.join("\n") + "\n");

// ---------------------------------------------------------------- ffmpeg
const T = grid(total).toFixed(2);
// fps: one frame every 1/25 s; tpad: the concat list drops the last screen's duration, so the last frame
// is repeated and -t cuts the video at its exact length.
const vf = [
  `fps=${FPS}`,
  "tpad=stop_mode=clone:stop_duration=60",
  "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=white",
  "format=yuv420p",
].join(",");
// The sound is mixed to a plain WAV first, then encoded with the picture: encoding the mix directly gave
// the AAC encoder irregular chunks, and it wrote thousands of 1-sample packets that stall the Windows player.
const mixed = path.join(dir, "mix.wav");
const delays = clips.map((c, i) => `[${i}:a]atrim=start=${c.lead.toFixed(3)}:duration=${c.len.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,adelay=${Math.round(videoTime(c.from) * 1000)}:all=1[a${i}]`).join(";");
const mix = `${clips.map((_, i) => `[a${i}]`).join("")}amix=inputs=${clips.length}:normalize=0:dropout_transition=0,apad=whole_dur=${T},pan=stereo|c0=c0|c1=c0[aout]`;
execFileSync(ffmpeg, ["-nostdin", "-y", "-loglevel", "error", ...clips.flatMap((c) => ["-i", c.file]),
  "-filter_complex", `${delays};${mix}`, "-map", "[aout]", "-t", T, "-c:a", "pcm_s16le", "-ar", "48000", mixed], { stdio: "inherit" });
execFileSync(ffmpeg, ["-nostdin", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-i", mixed,
  "-filter_complex", `[0:v]${vf}[vout]`, "-map", "[vout]", "-map", "1:a",
  "-t", T, "-r", String(FPS), "-c:v", "libx264", "-preset", "medium", "-crf", "21", "-g", String(FPS * 2), "-keyint_min", String(FPS * 2),
  "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-movflags", "+faststart", video], { stdio: "inherit" });

// Check: the picture and the sound must both last the whole video (a filter that drops frames would end
// the picture early, and a player would seem to hang there).
function trackEnd(stream) {
  const out = execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-i", video, "-map", stream, "-c", "copy", "-f", "framecrc", "-"], { maxBuffer: 1 << 28 }).toString();
  const tb = /#tb \d+: 1\/(\d+)/.exec(out);
  const rows = out.split("\n").filter((l) => /^\s*\d+,/.test(l)).map((l) => l.split(",").map((x) => x.trim()));
  const last = rows[rows.length - 1];
  return (+last[2] + +last[3]) / +tb[1];
}
// ...and the sound must come in regular packets of 1024 samples (only the last one may be shorter).
const audioRows = execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-i", video, "-map", "0:a", "-c", "copy", "-f", "framecrc", "-"], { maxBuffer: 1 << 28 })
  .toString().split("\n").filter((l) => /^\s*\d+,/.test(l)).map((l) => +l.split(",")[3]);
const odd = audioRows.slice(0, -1).filter((d) => d !== 1024).length;
if (odd) throw new Error(`the audio track has ${odd} packets that are not 1024 samples long`);
const ends = { video: trackEnd("0:v"), audio: trackEnd("0:a") };
for (const [k, e] of Object.entries(ends)) {
  if (Math.abs(e - +T) > 0.2) throw new Error(`the ${k} track ends at ${e.toFixed(2)} s, the video should last ${T} s`);
}

clips.forEach((c, i) => {
  if (clips[i + 1] && videoTime(c.to) > videoTime(clips[i + 1].from) + 0.05) console.warn(`warning: voice ${c.key} overlaps ${clips[i + 1].key}`);
});
console.log(`${frames.length} recorded frames, ${screens.length} screens: ${recorded.toFixed(1)} s recorded -> ${total.toFixed(1)} s of video, ${clips.length} voice clips, picture and sound both ${T} s -> ${video} (${(fs.statSync(video).size / 1e6).toFixed(1)} MB)`);
