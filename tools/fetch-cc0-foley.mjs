// Rebuild the licensed Foley edits from the Freesound high-quality previews.
// Run with Node 22+ and FFmpeg on PATH. Optional first arg is a cache of source ID .ogg files.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const recordings = [
  ["patchytherat", 531566, "Puddle footsteps", [
    ["puddle-a", 7.18, .49, -3], ["puddle-b", 9.24, .48, 7],
  ]],
  ["IENBA", 698697, "Footsteps on Metal", [
    ["metal-step-a", 0, .57, -3], ["metal-step-b", 1.49, .57, -3], ["metal-step-c", 3.04, .65, -3],
  ]],
  ["Soup_UnderScore", 708023, "Heavy Boots Crushing Glass on Tiled Floor SFX", [["glass-crunch", 2.68, .91, 10]]],
  ["timonunderwater", 532788, "School Door With Metal Latch Inside", [["door-latch", .558, .57, -2]]],
  ["kyles", 452603, "Door Wood Metal Latch Grab Unlock Rattle", [["door-rattle", 12.15, .76, 1]]],
  ["LampEight", 402459, "Door Close Heavy Metal Glass Slow Creak Seal Theatre", [["door-creak", 8.50, 1.10, 2]]],
  ["kyles", 406197, "Door Metal Big Heavy Close Kinda Slam Thud Echo Offmic", [["door-slam", .235, 1.23, -2]]],
  ["zazz.sound.design", 435290, "Cloth Rustle 2", [["cloth-a", .06, .55, 6], ["cloth-b", 24.19, .65, 5]]],
  ["zazz.sound.design", 435291, "Cloth Rustle 1", [["cloth-c", 6.97, .70, 5]]],
  ["ShaneF91", 386573, "Heavy Breathing 1", [["breath-calm", .31, 5.98, 0]]],
  ["perspektywa_tn", 844097, "Heavy Breathing Female", [["breath-panic", .64, 5.58, -6]]],
  ["EverydaySounds", 125064, "Faulty Fluorescent Light Starter & Hum", [["ballast-starter", .19, 1.55, 3]]],
  ["kyles", 454098, "Neon Tube Fluorescent Light Hum CU2", [["ballast-hum", 5, 4.04, 0, "loop"]]],
  ["Osvoldon", 653294, "Big Structure Collision Heard From Inside", [["ceiling-thud", 0, 1.89, -8]]],
  ["kyles", 452587, "Crowbar Metal Drag on Concrete Scrape", [["metal-drag", 20.66, 1.02, 0]]],
  ["AcousticEel", 877756, "Rolling Metal Cart/Table", [["cart-roll", 17.53, .28, -7]]],
  ["reconsider59", 397994, "Noisy Rolling Metal Cart on Rubber Wheels", [["cart-squeak", 16.62, .54, 5]]],
  ["VSokorelos", 346169, "Cardboard Box Drop", [["cardboard-drop", .475, .66, -2]]],
  ["LewisEmmott5", 732030, "Small Corridor IR", [["corridor-ir", .164, .56, -2, "ir"]]],
  ["djericmark", 732132, "GARAGE 0.78s CORRIDOR-STAIRS IR REVERB", [["stair-ir", 0, .78, -2, "ir"]]],
];
const destination = fileURLToPath(new URL("../assets/audio/cc0-foley/", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "latchlight-foley-"));
const cache = process.argv[2] && resolve(process.argv[2]);
const fetchFile = (url, target) =>
  execFileSync("curl", ["-fsSL", "--retry", "1", "--max-time", "35", url, "-o", target]);
mkdirSync(destination, { recursive: true });

function mediaInfo(input) {
  const result = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "a:0",
    "-show_entries", "stream=codec_name,channels,sample_rate:format=duration", "-of", "json", input]));
  if (!result.streams?.[0] || !(Number(result.format.duration) > 0)) throw new Error("No decodable audio");
  return { ...result.streams[0], duration: Number(result.format.duration) };
}

function edit(input, [name, start, duration, gain, mode]) {
  const file = name + ".wav";
  const output = join(temp, file);
  const fade = Math.min(.08, duration * .14);
  const args = ["-hide_banner", "-loglevel", "error", "-nostdin", "-ss", String(start), "-i", input];
  if (mode === "loop") {
    // Body first, then a short equal-power crossfade from tail back into the head.
    args.push("-filter_complex", "[0:a]asplit=3[a][b][c];" +
      "[a]atrim=start=0.04:end=4,asetpts=PTS-STARTPTS[body];" +
      "[b]atrim=start=4:end=4.04,asetpts=PTS-STARTPTS[tail];" +
      "[c]atrim=end=0.04,asetpts=PTS-STARTPTS[head];" +
      "[tail][head]acrossfade=d=0.04:c1=qsin:c2=qsin[seam];[body][seam]concat=v=0:a=1");
  } else {
    const filters = [`volume=${gain}dB`, `afade=t=out:st=${duration - fade}:d=${fade}`];
    if (mode !== "ir") filters.unshift("afade=t=in:d=0.004");
    args.push("-t", String(duration), "-af", filters.join(","));
  }
  if (mode !== "ir") args.push("-ac", "1");
  execFileSync(process.env.FFMPEG ?? "ffmpeg", [...args, "-c:a", "pcm_s16le", "-ar", "44100", "-map_metadata", "-1",
    "-fflags", "+bitexact", "-flags:a", "+bitexact", "-y", output]);
  const info = mediaInfo(output);
  if (info.sample_rate !== "44100" || info.duration < duration - .07) throw new Error("Edit is incomplete");
  const sha = createHash("sha256").update(readFileSync(output)).digest("hex");
  // A remote or conversion failure leaves any previously shipped edit intact.
  renameSync(output, join(destination, file));
  return ["audio/cc0-foley/" + file, sha];
}

const credits = [];
try {
  for (const [author, id, title, edits] of recordings) {
    const source = `https://freesound.org/people/${author}/sounds/${id}/`;
    try {
      const page = join(temp, id + ".html");
      fetchFile(source, page);
      const html = readFileSync(page, "utf8");
      if (!/href="https?:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\//.test(html)) {
        throw new Error("Source does not show a CC0 dedication");
      }
      const pattern = new RegExp(`https://cdn\\.freesound\\.org/previews/\\d+/${id}_\\d+-lq\\.mp3`);
      const preview = html.match(pattern)?.[0]?.replace("-lq.mp3", "-hq.ogg");
      if (!preview) throw new Error("No matching high-quality preview");
      const local = cache && join(cache, id + ".ogg");
      const input = local && existsSync(local) ? local : join(temp, id + ".ogg");
      if (input !== local) fetchFile(preview, input);
      const info = mediaInfo(input);
      if (info.codec_name !== "vorbis") throw new Error("Unexpected preview codec");
      const files = Object.fromEntries(edits.map(spec => edit(input, spec)));
      credits.push({
        title, creators: author + " / Freesound", license: "CC0 1.0",
        notes: edits[0][4] === "ir" ? "Recorded room response, excerpted and resampled from the HQ preview." :
          "Recorded sound trimmed and mastered for in-game playback from the HQ preview.",
        source: [source, preview, "https://creativecommons.org/publicdomain/zero/1.0/"], files,
      });
    } catch (error) {
      process.stderr.write(`${id} ${title}: ${error.message}\n`);
      process.exitCode = 1;
    }
  }
  process.stdout.write(JSON.stringify(credits, null, 2) + "\n");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
