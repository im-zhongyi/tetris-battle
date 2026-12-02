// Lossless MP3 trim: keeps whole MPEG Layer III frames from the start (no re-encode).
// Usage: node scripts/cut-mp3.mjs <input.mp3> <output.mp3> <seconds>
import { readFileSync, writeFileSync } from 'node:fs';

const [input, output, secondsArg] = process.argv.slice(2);
const limit = Number(secondsArg);
if (!input || !output || !(limit > 0)) {
  console.error('usage: node scripts/cut-mp3.mjs <input.mp3> <output.mp3> <seconds>');
  process.exit(1);
}

const BITRATES = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], // MPEG-1
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], // MPEG-2 / 2.5
};
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

function frameAt(buf, i) {
  if (i + 4 > buf.length || buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) return null;
  const version = (buf[i + 1] >> 3) & 3; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
  const layer = (buf[i + 1] >> 1) & 3; // 1 = Layer III
  const brIdx = buf[i + 2] >> 4;
  const srIdx = (buf[i + 2] >> 2) & 3;
  if (version === 1 || layer !== 1 || brIdx === 0 || brIdx === 15 || srIdx === 3) return null;
  const mpeg1 = version === 3;
  const bitrate = BITRATES[mpeg1 ? 1 : 2][brIdx] * 1000;
  const sampleRate = RATES[version][srIdx];
  const samples = mpeg1 ? 1152 : 576;
  const padding = (buf[i + 2] >> 1) & 1;
  const size = Math.floor(((samples / 8) * bitrate) / sampleRate) + padding;
  return { size, seconds: samples / sampleRate };
}

const buf = readFileSync(input);
let pos = 0;
if (buf.toString('latin1', 0, 3) === 'ID3') {
  pos = 10 + ((buf[6] << 21) | (buf[7] << 14) | (buf[8] << 7) | buf[9]);
}

const frames = [];
let kept = 0;
let total = 0;
let first = true;
while (pos < buf.length - 4) {
  const f = frameAt(buf, pos);
  if (!f) { pos++; continue; }
  const frame = buf.subarray(pos, pos + f.size);
  pos += f.size;
  // The Xing/Info header describes the whole original file, so drop it from the cut.
  if (first) {
    first = false;
    const head = frame.toString('latin1', 0, 64);
    if (head.includes('Xing') || head.includes('Info')) continue;
  }
  total += f.seconds;
  if (kept < limit) {
    frames.push(frame);
    kept += f.seconds;
  }
}

writeFileSync(output, Buffer.concat(frames));
console.log(`source ${total.toFixed(2)}s -> wrote ${kept.toFixed(2)}s (${frames.length} frames) to ${output}`);
