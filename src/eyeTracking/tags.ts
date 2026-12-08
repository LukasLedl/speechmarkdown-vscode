import { SpeechMarkdown } from 'speechmarkdown-js';

/** Notation of a tag: Speech Markdown (all providers with SSML) or ElevenLabs audio tags. */
export type Engine = 'smd' | 'elevenlabs';
export type Category = 'pause' | 'emphasis' | 'prosody' | 'emotion' | 'sound';

export interface TagDef {
  id: string;
  label: string;
  icon: string;
  category: Category;
  engine: Engine;
  /** Template; {t} is replaced by the selected text. */
  template: string;
  /** true: the tag needs a selected range (wrap). */
  needsText: boolean;
}

const wrap = (id: string, label: string, icon: string, category: Category, tpl: string): TagDef =>
  ({ id, label, icon, category, engine: 'smd', template: tpl, needsText: true });
const ins = (id: string, label: string, icon: string, category: Category, tpl: string): TagDef =>
  ({ id, label, icon, category, engine: 'smd', template: tpl, needsText: false });
const eleven = (id: string, label: string, icon: string, category: Category, tag: string): TagDef =>
  ({ id, label, icon, category, engine: 'elevenlabs', template: `[${tag}] {t}`, needsText: false });

export const TAGS: TagDef[] = [
  // Speech Markdown (for all providers with SSML, converted by js-tts-wrapper)
  ins('pause-300', 'Short pause', '·', 'pause', '[break:"300ms"] '),
  ins('pause-600', 'Medium pause', '··', 'pause', '[break:"600ms"] '),
  ins('pause-1000', 'Long pause', '···', 'pause', '[break:"1s"] '),
  ins('pause-2000', 'Very long pause', '····', 'pause', '[break:"2s"] '),
  wrap('emph-strong', 'Strongly emphasize', '‼', 'emphasis', '({t})[emphasis:"strong"]'),
  wrap('emph-moderate', 'Emphasize', '!', 'emphasis', '({t})[emphasis:"moderate"]'),
  wrap('emph-reduced', 'Tone down', '…', 'emphasis', '({t})[emphasis:"reduced"]'),
  wrap('rate-slow', 'Slow', '🐢', 'prosody', '({t})[rate:"slow"]'),
  wrap('rate-fast', 'Fast', '🐇', 'prosody', '({t})[rate:"fast"]'),
  wrap('pitch-high', 'Higher', '↑', 'prosody', '({t})[pitch:"high"]'),
  wrap('pitch-low', 'Lower', '↓', 'prosody', '({t})[pitch:"low"]'),
  wrap('vol-loud', 'Louder', '🔊', 'prosody', '({t})[vol:"loud"]'),
  wrap('vol-soft', 'Softer', '🔉', 'prosody', '({t})[vol:"soft"]'),
  wrap('whisper', 'Whisper', '🤫', 'prosody', '({t})[whisper]'),
  // ElevenLabs audio tags (v3), placed before the text
  eleven('el-excited', 'Excited', '😄', 'emotion', 'excited'),
  eleven('el-sad', 'Sad', '😢', 'emotion', 'sad'),
  eleven('el-angry', 'Angry', '😠', 'emotion', 'angry'),
  eleven('el-curious', 'Curious', '🤔', 'emotion', 'curious'),
  eleven('el-sarcastic', 'Sarcastic', '😏', 'emotion', 'sarcastic'),
  eleven('el-whispers', 'Whispers', '🤫', 'emotion', 'whispers'),
  eleven('el-laughs', 'Laughs', '😂', 'sound', 'laughs'),
  eleven('el-sighs', 'Sighs', '😮‍💨', 'sound', 'sighs'),
  eleven('el-crying', 'Crying', '😭', 'sound', 'crying'),
  eleven('el-clears', 'Clears throat', '🗣', 'sound', 'clears throat'),
  eleven('el-short', 'Brief pause', '·', 'pause', 'short pause'),
  eleven('el-long', 'Extended pause', '···', 'pause', 'long pause'),
];

export const CATEGORIES: { id: Category; label: string }[] = [
  { id: 'pause', label: 'Pauses' },
  { id: 'emphasis', label: 'Emphasis' },
  { id: 'prosody', label: 'Rate & pitch' },
  { id: 'emotion', label: 'Emotion' },
  { id: 'sound', label: 'Sounds' },
];

export function findTag(id: string): TagDef | undefined {
  return TAGS.find(t => t.id === id);
}

/** Applies a tag to text (text may be empty). */
export function applyTag(tag: TagDef, text: string): string {
  const t = text.trim();
  if (!tag.template.includes('{t}')) { return tag.template; }
  if (!t && tag.needsText) { return ''; }
  const out = tag.template.replace('{t}', t);
  return t ? out : out.trimEnd() + ' ';
}

// ---------- Pauses: equivalent in both notations ----------
// Pauses should work with every voice, whether written as an ElevenLabs tag ([short pause]) or as Speech Markdown
// ([12s], [500ms], [break:"strong"]). Speech Markdown → ElevenLabs is done by speechmarkdown-js;
// the other direction (ElevenLabs pause → SSML) is not supported by speechmarkdown-js, so it happens here.

/**
 * ElevenLabs pause tags and the equivalent Speech Markdown pause. The strengths match the seconds that
 * speechmarkdown-js itself uses for ElevenLabs (medium 0.5 s, strong 0.8 s, x-strong 1.2 s), so both
 * directions give the same pause.
 */
export const PAUSE_TAGS: Record<string, { strength: string; seconds: number }> = {
  'short pause': { strength: 'medium', seconds: 0.5 },
  'pause': { strength: 'strong', seconds: 0.8 },
  'long pause': { strength: 'x-strong', seconds: 1.2 },
};
const PAUSE_TAG_RE = /\[(short pause|long pause|pause)\]/gi;
/** Pause as <break time="…"/>, as speechmarkdown-js outputs it for ElevenLabs. */
const BREAK_TAG_RE = /<break time="([\d.]+)(ms|s)"\s*\/>/g;

/**
 * Does the ElevenLabs model understand audio tags instead of SSML pauses? eleven_v3 (and newer) has no <break>, but
 * [short pause], [pause] and [long pause]. The v2 models (multilingual, flash, turbo) support <break> up to 3 s.
 */
export const usesAudioTags = (model: string): boolean => /^eleven_v([3-9]|\d\d)/.test(model);

const smd = new SpeechMarkdown();
const seconds = (n: string, unit: string): number => (unit === 'ms' ? parseFloat(n) / 1000 : parseFloat(n));

const ELEVEN_NAMES = TAGS.filter(t => t.engine === 'elevenlabs')
  .map(t => t.template.match(/\[(.+?)\]/)![1]);
const ELEVEN_RE = new RegExp(`\\[(?:${[...ELEVEN_NAMES, 'pause'].join('|')})\\]\\s?`, 'gi');
const WRAP_RE = /\(([^()\n]*)\)\[[^\]\n]*\]/g;
/** Speech Markdown pauses: [break:"2s"], [break:"strong"] and the short form [500ms] / [12s]. */
const BREAK_RE = /\[(?:break\s*:\s*"[^"\n]*"|\d+(?:\.\d+)?(?:ms|s))\]\s?/g;

/** Removes all tags (both notations), for providers without SSML and for plain text. */
export function stripAllTags(s: string): string {
  return s.replace(WRAP_RE, '$1').replace(BREAK_RE, '').replace(ELEVEN_RE, '');
}

/**
 * Text for providers with SSML: ElevenLabs pauses become Speech Markdown pauses, other ElevenLabs tags (laughing,
 * sighing …) have no SSML counterpart and are removed. Speech Markdown stays (the wrapper turns it into SSML).
 */
export function toSsmlText(s: string): string {
  return s
    .replace(PAUSE_TAG_RE, (_m, n: string) => `[break:"${PAUSE_TAGS[n.toLowerCase()].strength}"]`)
    .replace(ELEVEN_RE, '');
}

/**
 * Text for ElevenLabs. speechmarkdown-js turns all pause forms into <break time="…"/> and other
 * modifiers into plain text (whisper becomes [whispers] first). Then, depending on the model:
 *  - eleven_v3: <break> becomes the matching pause tag ([short pause] / [pause] / [long pause])
 *  - v2 models: pause tags become <break>, pauses over 3 s are split into several <break>
 */
export function toElevenText(s: string, model = 'eleven_v3'): string {
  const t = smd.toSSML(s.replace(/\(([^()\n]*)\)\[whisper\]/g, '[whispers] $1'), { platform: 'elevenlabs' });
  if (usesAudioTags(model)) {
    return t.replace(BREAK_TAG_RE, (_m, n: string, unit: string) => {
      const sec = seconds(n, unit);
      return sec >= 1 ? '[long pause]' : sec >= 0.7 ? '[pause]' : '[short pause]';
    });
  }
  return t
    .replace(PAUSE_TAG_RE, (_m, n: string) => `<break time="${PAUSE_TAGS[n.toLowerCase()].seconds}s"/>`)
    .replace(BREAK_TAG_RE, (m, n: string, unit: string) => {
      const sec = seconds(n, unit);
      if (sec <= 3) { return m; }
      const parts: string[] = [];
      for (let left = sec; left > 0.001; left -= 3) { parts.push(`<break time="${Math.round(Math.min(3, left) * 100) / 100}s"/>`); }
      return parts.join(' ');
    });
}

export interface Segment { speaker?: string; text: string; }

/** Splits a document into paragraphs. Lines like "@Anna: Text" set the speaker until the next marker. */
export function splitSegments(doc: string): Segment[] {
  const out: Segment[] = [];
  let speaker: string | undefined;
  for (const para of doc.split(/\n\s*\n/)) {
    let p = para.trim();
    if (!p) { continue; }
    const m = p.match(/^@([\p{L}\p{N}_-]+):\s*/u);
    if (m) { speaker = m[1]; p = p.slice(m[0].length); }
    if (p) { out.push({ speaker, text: p.replace(/\n/g, ' ') }); }
  }
  return out;
}
