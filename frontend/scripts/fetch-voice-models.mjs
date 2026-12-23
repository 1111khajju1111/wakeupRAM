// Downloads the on-device speech library and models into the Android project.
// They are too big for Git. Every file is checked against a known SHA-256, so
// a changed or damaged download is never built into the app.
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "../android/app");
const voice = join(app, "src/main/assets/voice");
const releases = "https://github.com/k2-fsa/sherpa-onnx/releases/download";
const kws = "sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20";
const epoch = "epoch-13-avg-2-chunk-16-left-64";

const downloads = [
  {
    url: `${releases}/v2.0.4/sherpa-onnx-static-link-onnxruntime-2.0.4.aar`,
    sha256: "0a8a733aeec4da28f0a22375606ee1c7d8b9c7125babd707a9a0d4e3a3975087",
    to: join(app, "libs/sherpa-onnx.aar"),
  },
  {
    url: `${releases}/asr-models/silero_vad.onnx`,
    sha256: "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6",
    to: join(voice, "silero_vad.onnx"),
  },
  {
    url: `${releases}/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx`, // their spelling
    sha256: "ce2c5db3fb2c438f1d58de35577c951bc27ea0d41ef74968de4a480a1a59e39b",
    to: join(voice, "speaker.onnx"),
  },
  {
    url: `${releases}/kws-models/${kws}.tar.bz2`,
    sha256: "68447f4fbc67e70eee3a93961f36e81e98f47aef73ce7e7ca00885c6cd3616a6",
    unpack: {
      [`encoder-${epoch}.int8.onnx`]: "kws-encoder.int8.onnx",
      [`decoder-${epoch}.onnx`]: "kws-decoder.onnx",
      [`joiner-${epoch}.int8.onnx`]: "kws-joiner.int8.onnx",
      "tokens.txt": "kws-tokens.txt",
    },
  },
];

mkdirSync(voice, { recursive: true });
mkdirSync(join(app, "libs"), { recursive: true });
const hash = (data) => createHash("sha256").update(data).digest("hex");

async function download({ url, sha256 }) {
  console.log(`Downloading ${url.split("/").pop()} ...`);
  const response = await globalThis.fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (hash(data) !== sha256) throw new Error(`${url} is not the expected file. Nothing was installed from it.`);
  return data;
}

for (const item of downloads) {
  if (item.to) {
    if (existsSync(item.to) && hash(readFileSync(item.to)) === item.sha256) continue;
    writeFileSync(item.to, await download(item));
    continue;
  }
  if (Object.values(item.unpack).every((name) => existsSync(join(voice, name)))) continue;
  const work = mkdtempSync(join(tmpdir(), "ram-voice-"));
  try {
    writeFileSync(join(work, "models.tar.bz2"), await download(item));
    // Windows 10+, macOS and Linux all have tar. A relative name, because
    // some versions read "C:" as a remote machine.
    execFileSync("tar", ["-xjf", "models.tar.bz2"], { cwd: work, stdio: "inherit" });
    for (const [from, to] of Object.entries(item.unpack)) copyFileSync(join(work, kws, from), join(voice, to));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
// The strict spelling is always on; the app adds others (Sensitivity in SpeechModels.kt).
writeFileSync(join(voice, "kws-keywords.txt"), "HH EY1 R AA1 M :1.0 #0.25 @HEY_RAM\n");
console.log("Voice models are in place.");
