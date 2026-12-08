import { applyTag, findTag, toSsmlText, toElevenText, stripAllTags, splitSegments, usesAudioTags } from '../../src/eyeTracking/tags';
import { Predictor, extractStory, completePhrase, sentenceStart } from '../../src/eyeTracking/prediction';
import * as fs from 'fs';
import { isTextTarget } from '../../src/eyeTracking/target';
import { PROVIDERS, missingFields, migrateKeys, explainLoadError, providerInfo, voiceLang, isAuthError } from '../../src/tts/providers';
import { audioMime, loadLame, wavToMp3 } from '../../src/tts/audio';
let fail = 0;
const eq = (n: string, a: unknown, b: unknown) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) fail++; console.log(ok ? 'OK  ' : 'FAIL', n, ok ? '' : JSON.stringify(a)); };
eq('wrap', applyTag(findTag('whisper')!, 'Das ist geheim'), '(Das ist geheim)[whisper]');
eq('pause', applyTag(findTag('pause-600')!, ''), '[break:"600ms"] ');
eq('eleven', applyTag(findTag('el-laughs')!, 'Na so was'), '[laughs] Na so was');
eq('ssml strip', toSsmlText('[laughs] Hallo'), 'Hallo');
eq('eleven conv', toElevenText('(Psst)[whisper] [break:"2s"] Ja'), '[whispers] Psst [long pause] Ja');
eq('strip', stripAllTags('[laughs] (Hi)[rate:"slow"] du'), 'Hi du');
eq('segments', splitSegments('@Anna: Hallo\n\nNoch\n\n@Ben: Hi').map(x => x.speaker), ['Anna', 'Anna', 'Ben']);
const p = new Predictor();
p.loadWords(fs.readFileSync(__dirname + '/../../data/eyeTracking/de_words.txt', 'utf8'));
p.loadPhrases(fs.readFileSync(__dirname + '/../../data/eyeTracking/de_phrases.txt', 'utf8'));
eq('prefix', p.suggest('ha', undefined).includes('hat'), true);
eq('bigram', p.suggest('', 'guten')[0], 'morgen');
eq('target untitled', isTextTarget({ scheme: 'untitled', languageId: 'plaintext', fileName: 'Untitled-1' }), true);
eq('target txt', isTextTarget({ scheme: 'file', languageId: 'plaintext', fileName: 'C:\\a\\brief.txt' }), true);
eq('target smd', isTextTarget({ scheme: 'file', languageId: 'speechmarkdown', fileName: 'x.smd' }), true);
eq('no target json', isTextTarget({ scheme: 'file', languageId: 'json', fileName: 'package.json' }), false);
eq('no target ts', isTextTarget({ scheme: 'file', languageId: 'typescript', fileName: 'a.ts' }), false);
eq('no target output', isTextTarget({ scheme: 'output', languageId: 'Log', fileName: 'x' }), false);
eq('no target untitled json', isTextTarget({ scheme: 'untitled', languageId: 'json', fileName: 'Untitled-2' }), false);
const story = 'Mia ging mit Luna in den Park. Luna fand einen Ball. Der Ball war rot. Mia lachte. Der Hund bellte. @Ben: Hallo Mia, Sie sehen Luna.';
eq('story', extractStory(story), ['Luna', 'Mia', 'Ball']);
eq('story no sentence-initial article', extractStory('Der Hund lief. Der Hund bellte.').includes('Der'), false);
eq('story without the word being typed', extractStory('Mia sah Luna. Dann kam Luna. Lun', 'Mia sah Luna. Dann kam Luna. Lun'.length), ['Luna']);
eq('story line start', extractStory('Es war einmal ein Hund.\nHund Max bellte. Der Hund schlief.'), ['Hund']);
const p2 = new Predictor();
p2.loadWords(fs.readFileSync(__dirname + '/../../data/eyeTracking/de_words.txt', 'utf8'));
p2.registerStory(['Lunaria']);
eq('story boost', p2.suggest('lun', undefined)[0], 'Lunaria');
eq('isBase', [p2.isBase('hat'), p2.isBase('Lunaria')], [true, false]);
const ph = ['Guten Morgen', 'Vielen Dank für deine Hilfe.'];
eq('phrase rest', completePhrase(ph, 'vielen d'), 'ank für deine Hilfe.');
eq('phrase too short', completePhrase(ph, 'Gu'), undefined);
eq('phrase only from the second word', [completePhrase(ph, 'Gute'), completePhrase(ph, 'Guten '), completePhrase(ph, 'guten m')], [undefined, 'Morgen', 'orgen']);
eq('phrase already complete', completePhrase(ph, 'Guten Morgen'), undefined);
eq('sentence start', sentenceStart('@Anna: Das war schön. Vielen'), 'Vielen');
eq('sentence start new', sentenceStart('Ende. '), '');
// Providers: all engines of js-tts-wrapper (except "mock") are known
const factory = fs.readFileSync(__dirname + '/../../node_modules/js-tts-wrapper/cjs/factory.js', 'utf8');
const engines = [...factory.matchAll(/case "([a-z-]+)":/g)].map(m => m[1]).filter(e => e !== 'mock');
eq('all providers', engines.filter(e => !PROVIDERS.some(p => p.id === e)), []);
eq('sapi without keys', missingFields('sapi', undefined), []);
eq('witai token missing', missingFields('witai', {}).map(f => f.key), ['token']);
eq('google one field is enough', missingFields('google', { apiKey: 'x' }), []);
eq('migration', migrateKeys({ azure: { key: 'k', region: 'r' }, elevenlabs: { key: 'e' } }),
  { azure: { region: 'r', subscriptionKey: 'k' }, elevenlabs: { apiKey: 'e' } });
eq('package missing', explainLoadError('polly', "Cannot find package '@aws-sdk/client-polly' imported from x"),
  'Amazon Polly needs the npm package "@aws-sdk/client-polly", which is not bundled with this extension.');
eq('language from name', [
  voiceLang('Cloud-edge-de-AT-JonasNeural', 'de-AT-JonasNeural', 'en-US'),
  voiceLang('Sherpa-piper-de_DE-dii-high', 'piper-de_DE-dii-high', 'de-DE'),
  voiceLang('TTS_MS_DE-DE_HEDDA_11.0', 'Microsoft Hedda Desktop', 'de-DE'),
  voiceLang('TTS_MS_EN-US_DAVID_11.0', 'Microsoft David Desktop', 'en-US'),
], ['de-AT', 'de-DE', 'de-DE', 'en-US']);
eq('ssml providers',['sapi', 'witai', 'elevenlabs'].map(p => !!providerInfo(p).ssml), [true, true, false]);
// WAV (as from SAPI) to MP3
const rate = 22050, n = rate / 2, wav = Buffer.alloc(44 + n * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVE', 8); wav.write('fmt ', 12);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24);
wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) { wav.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + i * 2); }
const mp3 = wavToMp3(wav, loadLame(__dirname + '/../../node_modules/lamejs/lame.min.js'));
eq('wav detected', audioMime(wav), 'audio/wav');
eq('mp3 created', [audioMime(mp3), mp3.length > 1000 && mp3.length < wav.length], ['audio/mpeg', true]);

// Dwell selection (media/eyeTracking/dwell.js): simulate gaze points every 11 ms (90 Hz)
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Dwell = require('../../media/eyeTracking/dwell.js');
const look = (tr: any, target: unknown, from: number, ms: number) => {
  const fired: unknown[] = []; let last: any;
  for (let t = from; t <= from + ms; t += 11) { last = tr.update(target, t); if (last.fire) { fired.push(last.fire); } }
  return { fired, last };
};
const A = { name: 'A' }, B = { name: 'B' };
let tr = Dwell.createTracker({ dwellMs: 800, graceMs: 200 });
eq('dwell: 0.5 s does not trigger', look(tr, A, 0, 500).fired.length, 0);
eq('dwell: A triggers after 0.8 s', look(tr, A, 511, 400).fired, [A]);
eq('dwell: staying on A does not trigger again', look(tr, A, 1000, 1500).fired.length, 0);
eq('dwell: away and back triggers again', [look(tr, null, 2600, 300).fired.length, look(tr, A, 2911, 1100).fired], [0, [A]]);
tr = Dwell.createTracker({ dwellMs: 800, graceMs: 200 });
look(tr, A, 0, 500);
eq('dwell: blink (150 ms) does not reset', [look(tr, null, 511, 150).fired.length, look(tr, A, 672, 350).fired], [0, [A]]);
tr = Dwell.createTracker({ dwellMs: 800, graceMs: 200 });
look(tr, A, 0, 600);
eq('dwell: switching to B starts over', [look(tr, B, 611, 600).fired.length, look(tr, B, 1222, 400).fired], [0, [B]]);
eq('dwell: progress 0..1', (() => { const t2 = Dwell.createTracker({ dwellMs: 800 }); return Math.round(look(t2, A, 0, 400).last.progress * 10) / 10; })(), 0.5);
// Secondary function: left eye closed (only the right eye detected) in the last 0.3 s before triggering
const lookW = (tr: any, target: unknown, from: number, ms: number, wink: boolean) => {
  const fired: [unknown, boolean][] = []; let last: any;
  for (let t = from; t <= from + ms; t += 11) { last = tr.update(target, t, wink); if (last.fire) { fired.push([last.fire, last.alt]); } }
  return { fired, last };
};
tr = Dwell.createTracker({ dwellMs: 800 });
eq('wink: closed the whole time → secondary function', lookW(tr, A, 0, 900, true).fired, [[A, true]]);
tr = Dwell.createTracker({ dwellMs: 800 });
eq('wink: never closed → normal', lookW(tr, A, 0, 900, false).fired, [[A, false]]);
tr = Dwell.createTracker({ dwellMs: 800 });
lookW(tr, A, 0, 300, false);
eq('wink: closed only after 0.3 s → secondary function', lookW(tr, A, 311, 600, true).fired, [[A, true]]);
tr = Dwell.createTracker({ dwellMs: 800 });
lookW(tr, A, 0, 700, false);
eq('wink: closed shortly before the end → waits, then secondary function',
  [lookW(tr, A, 711, 100, true).fired.length, lookW(tr, A, 822, 300, true).fired], [0, [[A, true]]]);
tr = Dwell.createTracker({ dwellMs: 800 });
lookW(tr, A, 0, 500, true);
eq('wink: opened again before the end → normal', lookW(tr, A, 511, 400, false).fired, [[A, false]]);
tr = Dwell.createTracker({ dwellMs: 800 });
lookW(tr, A, 0, 400, true); lookW(tr, A, 411, 30, false);
eq('wink: a short dropout does not interrupt', lookW(tr, A, 452, 500, true).fired, [[A, true]]);

const mp = Dwell.createMapper(400);
mp.learn({ screenX: 300, screenY: 900, clientX: 100, clientY: 200 });
eq('mapper: gaze → panel', mp.toClient(0.5, 0.75, 1920, 1080), { x: 760, y: 110 });
mp.resize(500);
eq('mapper: panel made taller, bottom edge stays', mp.toClient(0.5, 0.75, 1920, 1080), { x: 760, y: 210 });
// Detect rejected credentials (then a "Change credentials" button instead of only the raw message)
eq('auth: 401', isAuthError('Request failed with status code 401'), true);
eq('auth: Unauthorized', isAuthError('Mistral API error: Unauthorized'), true);
eq('auth: invalid api key', isAuthError('Invalid API key provided'), true);
eq('auth: ElevenLabs 401', isAuthError('ElevenLabs error 401: {"detail":{"status":"invalid_api_key"}}'), true);
eq('auth: no login error', isAuthError('Request failed with status code 500'), false);
eq('auth: network', isAuthError('getaddrinfo ENOTFOUND api.mistral.ai'), false);

// Pauses in both notations: ElevenLabs tags and Speech Markdown are interchangeable
eq('pause ssml: short', toSsmlText('Ja [short pause] nein'), 'Ja [break:"medium"] nein');
eq('pause ssml: long + pause', toSsmlText('a [long pause] b [pause] c'), 'a [break:"x-strong"] b [break:"strong"] c');
eq('pause ssml: sound tag removed', toSsmlText('[sighs] Na gut [12s] ok'), 'Na gut [12s] ok');
eq('pause v3: 12s', toElevenText('Ja [12s] nein', 'eleven_v3'), 'Ja [long pause] nein');
eq('pause v3: strong', toElevenText('Ja [break:"strong"] nein', 'eleven_v3'), 'Ja [pause] nein');
eq('pause v3: 300ms', toElevenText('Ja [300ms] nein', 'eleven_v3'), 'Ja [short pause] nein');
eq('pause v3: tags stay', toElevenText('[laughs] Ja [short pause] nein', 'eleven_v3'), '[laughs] Ja [short pause] nein');
eq('pause v2: short pause', toElevenText('Ja [short pause] nein', 'eleven_multilingual_v2'), 'Ja <break time="0.5s"/> nein');
eq('pause v2: strong', toElevenText('Ja [break:"strong"] nein', 'eleven_multilingual_v2'), 'Ja <break time="0.8s"/> nein');
eq('pause v2: 7s split', toElevenText('Ja [7s] nein', 'eleven_flash_v2_5'), 'Ja <break time="3s"/> <break time="3s"/> <break time="1s"/> nein');
eq('pause: models', [usesAudioTags('eleven_v3'), usesAudioTags('eleven_multilingual_v2'), usesAudioTags('eleven_flash_v2_5')], [true, false, false]);
eq('pause strip: all forms', stripAllTags('a [12s] b [break:"strong"] c [short pause] d'), 'a b c d');

process.exit(fail ? 1 : 0);
