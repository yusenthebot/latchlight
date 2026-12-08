// Rebuild the licensed Foley edits from the Freesound high-quality previews.
// Run with Node 22+ and FFmpeg on PATH. Optional first arg is a cache of source ID .ogg files.
import { execFileSync, spawnSync } from "node:child_process";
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
const commercial = [
  ["amsaenz03", 788231, "Boots Heavy Steps Concrete Jogging and Stops_PSE_FTS_kbvAd", [
    ["boot-drive-a", 3.202, .20, -4, "close"], ["boot-drive-b", 3.663, .21, -4, "close"],
    ["boot-drive-c", 9.835, .22, -4, "close"],
  ]],
  ["jtnewlin13", 349865, "Footsteps on Tile", [
    ["boot-tile-a", 2.208, .34, -4, "boot"], ["boot-tile-b", 2.782, .36, -4, "boot"],
    ["boot-tile-c", 3.784, .37, -4, "boot"], ["boot-tile-d", 4.374, .34, -4, "boot"],
    ["boot-tile-e", 6.416, .34, -4, "boot"],
  ]],
  ["SoftDistortionFX", 465299, "Concrete Footsteps", [
    ["boot-concrete-a", .391, .30, -4, "close"], ["boot-concrete-b", .811, .33, -4, "close"],
    ["boot-concrete-c", 1.214, .34, -4, "close"], ["boot-concrete-d", 1.632, .34, -4, "close"],
  ]],
  ["jtnewlin13", 349865, "Footsteps on Tile (smooth concrete alternate)", [
    ["boot-concrete-e", 4.832, .35, -4, "boot"],
  ]],
  ["ChristopherJngs", 861369, "Splashing Footsteps Shallow Water", [
    ["boot-wet-a", .917, .38, -4, "close"], ["boot-wet-b", 1.443, .36, -4, "close"],
    ["boot-wet-c", 3.593, .40, -4, "close"], ["boot-wet-d", 4.811, .35, -4, "close"],
  ]],
  ["launemax", 249911, "footsteps in a water puddle", [["boot-wet-e", 5.218, .38, -4, "close"]]],
  ["IENBA", 698697, "Footsteps on Metal (stair contacts)", [
    ["boot-metal-a", .005, .31, -5, "close"], ["boot-metal-b", 1.481, .31, -5, "close"],
    ["boot-metal-c", 2.981, .30, -5, "close"], ["boot-metal-d", 4.498, .32, -5, "close"],
    ["boot-metal-e", 5.989, .32, -5, "close"],
  ]],
  ["Fission9", 521589, "Hiking Boot Footsteps on Wooden Planks", [
    ["boot-wood-a", .060, .25, -4, "close"], ["boot-wood-b", .502, .27, -4, "close"],
    ["boot-wood-c", .904, .27, -4, "close"],
  ]],
  ["taure", 362777, "Walking_Wood.mp3", [
    ["boot-wood-d", 2.656, .40, -4, "close"], ["boot-wood-e", 5.047, .40, -4, "close"],
  ]],
  ["BlondPanda", 778603, "Glass Shards Crunching 10", [["boot-debris-a", .257, .43, -5, "close"]]],
  ["BlondPanda", 778601, "Glass_Shards_Crunching_08", [["boot-debris-b", .006, .36, -5, "close"]]],
  ["BlondPanda", 778600, "Glass_Shards_Crunching_07", [["boot-debris-c", .144, .37, -5, "close"]]],
  ["BlondPanda", 778598, "Glass_Shards_Crunching_05", [
    ["boot-debris-d", .176, .36, -5, "close"], ["glass-settle", .595, .65, -7, "close"],
  ]],
  ["Soup_UnderScore", 708023, "Heavy Boots Crushing Glass on Tiled Floor SFX", [
    ["boot-debris-e", 1.104, .35, -5, "close"],
  ]],
  ["dslrguide", 321477, "Concrete Hit", [["stone-hit-a", 0, .29, -3, "close"]]],
  ["dslrguide", 321478, "Concrete Hit 2", [["stone-hit-b", .435, .36, -3, "close"]]],
  ["loganzsound", 843339, "Concrete Breaks Several Denoised", [["stone-grit", 3.41, .48, -7, "close"]]],
  ["Stereo Surgeon", 262516, "Metal Sheet Hit", [["steel-hit-a", 0, .39, -3, "close"]]],
  ["Mihacappy", 825197, "metcollide1.wav", [["steel-hit-b", 0, .33, -3, "close"]]],
  ["Mihacappy", 828150, "ting2.wav", [["steel-ring", .151, .46, -5, "close"]]],
  ["loganzsound", 774268, "wood_tear", [
    ["wood-split-a", 1.584, .37, -3, "close"], ["wood-split-b", 2.182, .29, -4, "close"],
  ]],
  ["loganzsound", 784151, "Glass break hammer", [["pane-break", .006, .79, -3, "close"]]],
  ["magnuswaker", 540076, "Meat Slap 2", [["flesh-slap-a", .088, .31, -3, "close"]]],
  ["Eneasz", 194456, "wet slop plop.wav", [
    ["flesh-slap-b", .461, .19, -3, "close"], ["flesh-wet-a", 2.683, .41, -3, "close"],
    ["flesh-wet-b", 6.773, .42, -3, "close"],
  ]],
  ["ValentinPetiteau", 627626, "Clothes - fabric - tear - rip - bedsheet - close.wav", [
    ["flesh-tear", 12.707, .19, -4, "close"],
  ]],
  ["breadparticles", 584395, "celery crunching", [
    ["bone-a", .357, .25, -3, "close"], ["bone-b", 2.559, .23, -3, "close"],
  ]],
  ["Vrymaa", 734629, "Body - Fall, heavy dangerous", [
    ["body-drop-a", .468, .74, -3, "close"], ["body-drop-b", 4.228, .70, -4, "close"],
  ]],
  ["kyles", 629932, "switch breaker flip on off click close various.wav", [
    ["breaker-throw-a", .083, .29, -4, "close"], ["breaker-throw-b", 3.133, .31, -4, "close"],
  ]],
  ["Nox_Sound", 490309, "Object_Bullet_Shell_Concrete.wav", [
    ["brass-floor-a", .012, .115, -7, "close"], ["brass-floor-b", 2.275, .14, -7, "close"],
    ["brass-floor-c", 3.226, .14, -7, "close"], ["brass-floor-roll", .174, .51, -11, "close"],
  ]],
  ["fennelliott", 347360, "gun bolt.wav", [
    ["rifle-action-a", 1.46, .18, -5, "close"], ["rifle-action-b", 3.65, .19, -5, "close"],
  ]],
  ["Stoniac", 842731, "Glock17_Slide", [
    ["pistol-action-a", 4.028, .17, -5, "close"], ["pistol-action-b", 6.545, .18, -5, "close"],
  ]],
  ["cinnxi", 854720, "Heavy Rain Indoors - Window closed", [["window-rain", 4, 6.08, 14, "rain"]]],
];
const destination = fileURLToPath(new URL("../assets/audio/cc0-foley/", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "latchlight-foley-"));
const options = process.argv.slice(2);
const cachePath = options.find(arg => !arg.startsWith("--"));
const cache = cachePath && resolve(cachePath);
const selection = options.includes("--m2") ? commercial : [...recordings, ...commercial];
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
  if (mode === "rain") {
    args.push("-filter_complex", "[0:a]volume=" + gain + "dB,highpass=f=99,asplit=3[a][b][c];" +
      "[a]atrim=start=0.08:end=6,asetpts=PTS-STARTPTS[body];" +
      "[b]atrim=start=6:end=6.08,asetpts=PTS-STARTPTS[tail];" +
      "[c]atrim=end=0.08,asetpts=PTS-STARTPTS[head];" +
      "[tail][head]acrossfade=d=0.08:c1=qsin:c2=qsin[seam];[body][seam]concat=v=0:a=1");
  } else if (mode === "loop") {
    // Body first, then a short equal-power crossfade from tail back into the head.
    args.push("-filter_complex", "[0:a]asplit=3[a][b][c];" +
      "[a]atrim=start=0.04:end=4,asetpts=PTS-STARTPTS[body];" +
      "[b]atrim=start=4:end=4.04,asetpts=PTS-STARTPTS[tail];" +
      "[c]atrim=end=0.04,asetpts=PTS-STARTPTS[head];" +
      "[tail][head]acrossfade=d=0.04:c1=qsin:c2=qsin[seam];[body][seam]concat=v=0:a=1");
  } else if (mode === "close" || mode === "boot") {
    const shaping = [mode === "boot" ? "afftdn=nf=-44:tn=1" : "anull",
      "highpass=f=36", "afade=t=in:d=0.002", `afade=t=out:st=${duration - fade}:d=${fade}`];
    // Read floating-point peak after mono conversion. volumedetect uses
    // signed 16-bit and would misread overshoot already present in a preview.
    const probe = spawnSync(process.env.FFMPEG ?? "ffmpeg", [...args, "-loglevel", "info",
      "-t", String(duration), "-af", [...shaping, "aformat=channel_layouts=mono", "astats"].join(","),
      "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"] });
    const peak = Number(probe.stderr?.toString().match(/Peak level dB: ([-.\d]+)/)?.[1]);
    if (probe.status !== 0 || !Number.isFinite(peak)) throw new Error("No measurable peak in edit " + name);
    args.push("-t", String(duration), "-af", [...shaping, "aformat=channel_layouts=mono",
      `volume=${gain - peak}dB`].join(","));
  } else {
    const filters = [`volume=${gain}dB`, `afade=t=out:st=${duration - fade}:d=${fade}`];
    if (mode !== "ir") filters.unshift("afade=t=in:d=0.004");
    args.push("-t", String(duration), "-af", filters.join(","));
  }
  if (mode !== "ir") args.push("-ac", "1");
  execFileSync(process.env.FFMPEG ?? "ffmpeg", [...args, "-c:a", "pcm_s16le", "-ar", "44100", "-map_metadata", "-1",
    "-fflags", "+bitexact", "-flags:a", "+bitexact", "-y", output]);
  const info = mediaInfo(output);
  if (info.sample_rate !== "44100" || info.duration < duration - (mode === "rain" ? .09 : .07)) throw new Error("Edit is incomplete");
  const sha = createHash("sha256").update(readFileSync(output)).digest("hex");
  // A remote or conversion failure leaves any previously shipped edit intact.
  renameSync(output, join(destination, file));
  return ["audio/cc0-foley/" + file, sha];
}

const credits = [];
try {
  for (const [author, id, title, edits] of selection) {
    const source = `https://freesound.org/people/${encodeURIComponent(author)}/sounds/${id}/`;
    try {
      const page = join(temp, id + ".html");
      const cachedPage = cache && join(cache, id + ".html");
      if (!cachedPage || !existsSync(cachedPage)) fetchFile(source, page);
      const html = readFileSync(cachedPage && existsSync(cachedPage) ? cachedPage : page, "utf8");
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
