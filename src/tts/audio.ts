import * as fs from 'fs';
import * as vm from 'vm';

/** Detect the audio format from the first bytes. */
export function audioMime(b: Uint8Array): string {
  const s = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  if (s(0, 4) === 'RIFF' && s(8, 4) === 'WAVE') { return 'audio/wav'; }
  if (s(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) { return 'audio/mpeg'; }
  if (s(0, 4) === 'OggS') { return 'audio/ogg'; }
  return 'application/octet-stream';
}

interface Lame { Mp3Encoder: new (channels: number, rate: number, kbps: number) => { encodeBuffer(l: Int16Array, r?: Int16Array): Int8Array; flush(): Int8Array } }
let lame: Lame | undefined;

/**
 * lamejs (LGPL) is shipped unchanged as a separate file and loaded here in its own context
 * instead of bundling it into the extension.
 */
export function loadLame(file: string): Lame {
  if (!lame) {
    const ctx: Record<string, unknown> = { console };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx);
    lame = ctx.lamejs as Lame;
  }
  return lame;
}

/** 16-bit PCM WAV (mono or stereo) to MP3. Throws for other WAV variants. */
export function wavToMp3(wav: Uint8Array, lib: Lame, kbps = 96): Uint8Array {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const tag = (i: number) => String.fromCharCode(wav[i], wav[i + 1], wav[i + 2], wav[i + 3]);
  let channels = 0, rate = 0, bits = 0, format = 0;
  let data: Uint8Array | undefined;
  for (let i = 12; i + 8 <= wav.length;) {
    const id = tag(i), size = view.getUint32(i + 4, true);
    if (id === 'fmt ') {
      format = view.getUint16(i + 8, true); channels = view.getUint16(i + 10, true);
      rate = view.getUint32(i + 12, true); bits = view.getUint16(i + 22, true);
    } else if (id === 'data') {
      data = wav.subarray(i + 8, Math.min(wav.length, i + 8 + size));
    }
    i += 8 + size + (size % 2);
  }
  if (!data || format !== 1 || bits !== 16 || (channels !== 1 && channels !== 2)) {
    throw new Error(`Unsupported WAV format (format ${format}, ${bits} bit, ${channels} channels).`);
  }
  const pcm = new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength - (data.byteLength % 2)));
  const enc = new lib.Mp3Encoder(channels, rate, kbps);
  const parts: Int8Array[] = [];
  const block = 1152;
  if (channels === 1) {
    for (let i = 0; i < pcm.length; i += block) { parts.push(enc.encodeBuffer(pcm.subarray(i, i + block))); }
  } else {
    const n = pcm.length / 2, l = new Int16Array(n), r = new Int16Array(n);
    for (let i = 0; i < n; i++) { l[i] = pcm[2 * i]; r[i] = pcm[2 * i + 1]; }
    for (let i = 0; i < n; i += block) { parts.push(enc.encodeBuffer(l.subarray(i, i + block), r.subarray(i, i + block))); }
  }
  parts.push(enc.flush());
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(new Uint8Array(p.buffer, p.byteOffset, p.length), o); o += p.length; }
  return out;
}
