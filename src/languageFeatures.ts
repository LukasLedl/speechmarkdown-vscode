import * as vscode from "vscode";
import { hoverInfoArr } from "./hoverInfo";
import { PAUSE_TAGS, usesAudioTags } from "./eyeTracking/tags";

/**
 * Language features for Speech Markdown documents (language id "speechmarkdown"):
 * diagnostics, inlay hints for short forms, and hover/completion for ElevenLabs audio tags.
 */

/** Common ElevenLabs v3 audio tags. v3 also accepts free-form tags, so unknown ones are not reported. */
export const audioTags: { tag: string; description: string }[] = [
  { tag: "laughs", description: "Laughter" },
  { tag: "laughs harder", description: "Stronger laughter" },
  { tag: "chuckles", description: "Quiet laugh" },
  { tag: "sighs", description: "Sigh" },
  { tag: "exhales", description: "Audible breath out" },
  { tag: "clears throat", description: "Throat clearing" },
  { tag: "crying", description: "Crying voice" },
  { tag: "whispers", description: "Whispered speech" },
  { tag: "excited", description: "Excited tone" },
  { tag: "sad", description: "Sad tone" },
  { tag: "angry", description: "Angry tone" },
  { tag: "curious", description: "Curious tone" },
  { tag: "sarcastic", description: "Sarcastic tone" },
  { tag: "happy", description: "Happy tone" },
  { tag: "surprised", description: "Surprised tone" },
  { tag: "thoughtful", description: "Thoughtful tone" },
  { tag: "short pause", description: "Short pause" },
  { tag: "pause", description: "Pause" },
  { tag: "long pause", description: "Long pause" },
];

/** Pause tags work with every provider: they are converted to an SSML break (or a <break> for ElevenLabs v2). */
function pauseTag(content: string): { strength: string; seconds: number } | undefined {
  return PAUSE_TAGS[content.trim().toLowerCase()];
}

const extraModifiers = ["number", "cardinal", "digits", "chars", "mark"];

function knownModifiers(): Set<string> {
  const names = new Set<string>(extraModifiers);
  hoverInfoArr.forEach(info => info.markdownElements.forEach(el => names.add(el.element)));
  return names;
}

const BREAK_SHORT = /^\d+(\.\d+)?(ms|s)$/;
const AUDIO_TAG = /^[A-Za-z][A-Za-z '-]*$/;

/** TTS provider announced by another extension (e.g. Prosody Eye); wins over the speechmarkdown.* settings. */
export interface ActiveProvider {
  /** Engine id as in js-tts-wrapper, e.g. "elevenlabs", "sapi", "witai". */
  id: string;
  /** Name shown in messages, e.g. "Pirate (Wit.ai)". */
  label?: string;
  /** ElevenLabs model, e.g. "eleven_v3". */
  model?: string;
  /** false: the provider ignores SSML, so Speech Markdown modifiers have no effect. */
  ssml?: boolean;
}

/** API returned from activate() for other extensions. */
export interface SpeechMarkdownApi {
  /** Announce which provider will speak Speech Markdown documents; undefined goes back to the settings. */
  setActiveProvider(info: ActiveProvider | undefined): void;
}

let activeProvider: ActiveProvider | undefined;

function provider(): string {
  return activeProvider?.id ?? vscode.workspace.getConfiguration("speechmarkdown").get<string>("ttsProvider", "polly");
}

function providerLabel(): string {
  return activeProvider?.label ?? provider();
}

function elevenLabsModel(): string {
  return activeProvider?.model ??
    vscode.workspace.getConfiguration("speechmarkdown").get<string>("elevenlabs.model", "eleven_multilingual_v2");
}

export type BracketKind = "modifier" | "break" | "audioTag";

/** Decides what a [..] group means. `before` is the character in front of "[". */
export function classifyBracket(content: string, before: string): BracketKind {
  if (before === ")" || before === "#") return "modifier";
  if (BREAK_SHORT.test(content.trim())) return "break";
  if (content.indexOf(":") > -1 || knownModifiers().has(content.trim())) return "modifier";
  return AUDIO_TAG.test(content.trim()) ? "audioTag" : "modifier";
}

/** Keys of a modifier list like `rate:"slow";pitch:"high"`. Shorthands ('alias', /ipa/) are skipped. */
function modifierKeys(content: string): { key: string; offset: number }[] {
  const out: { key: string; offset: number }[] = [];
  let offset = 0;
  content.split(";").forEach(part => {
    const lead = part.length - part.trimStart().length;
    const key = part.trim().split(":")[0].trim();
    if (key && !/^['"\/\d]/.test(key)) out.push({ key, offset: offset + lead });
    offset += part.length + 1;
  });
  return out;
}

export function computeDiagnostics(doc: vscode.TextDocument): vscode.Diagnostic[] {
  const diags: vscode.Diagnostic[] = [];
  const known = knownModifiers();
  const prov = provider();
  for (let line = 0; line < doc.lineCount; line++) {
    const text = doc.lineAt(line).text;
    let i = text.indexOf("[");
    while (i > -1) {
      const end = text.indexOf("]", i);
      if (end === -1) {
        diags.push(new vscode.Diagnostic(new vscode.Range(line, i, line, i + 1),
          "Missing closing ']'.", vscode.DiagnosticSeverity.Error));
        break;
      }
      const content = text.substring(i + 1, end);
      const kind = classifyBracket(content, i > 0 ? text[i - 1] : "");
      const range = new vscode.Range(line, i, line, end + 1);
      if (kind === "modifier" || kind === "break") {
        modifierKeys(content).forEach(k => {
          if (!known.has(k.key)) {
            const start = i + 1 + k.offset;
            diags.push(new vscode.Diagnostic(new vscode.Range(line, start, line, start + k.key.length),
              `Unknown Speech Markdown modifier "${k.key}".`, vscode.DiagnosticSeverity.Warning));
          }
        });
        if (activeProvider?.ssml === false) {
          diags.push(new vscode.Diagnostic(range,
            `Speech Markdown has no effect with "${providerLabel()}": this provider does not support SSML, the tag is removed before speaking.`,
            vscode.DiagnosticSeverity.Information));
        }
      } else if (kind === "audioTag" && pauseTag(content)) {
        // Pauses are converted for every provider; only providers without SSML drop them
        if (prov !== "elevenlabs" && activeProvider?.ssml === false) {
          diags.push(new vscode.Diagnostic(range,
            `"[${content}]" has no effect with "${providerLabel()}": this provider does not support SSML, the pause is removed before speaking.`,
            vscode.DiagnosticSeverity.Information));
        }
      } else if (kind === "audioTag") {
        if (prov !== "elevenlabs") {
          diags.push(new vscode.Diagnostic(range,
            `"[${content}]" is an ElevenLabs audio tag. It has no effect with the current TTS provider "${providerLabel()}".`,
            vscode.DiagnosticSeverity.Warning));
        } else if (elevenLabsModel() !== "eleven_v3") {
          diags.push(new vscode.Diagnostic(range,
            `Audio tags need the ElevenLabs model "eleven_v3" (current: "${elevenLabsModel()}").`,
            vscode.DiagnosticSeverity.Warning));
        }
      }
      i = text.indexOf("[", end + 1);
    }
  }
  diags.forEach(d => (d.source = "Speech Markdown"));
  return diags;
}

const SHORT_FORMS: { re: RegExp; label: string; full: string }[] = [
  { re: /\+\+([^+\n]+)\+\+/g, label: "strong emphasis", full: '(text)[emphasis:"strong"]' },
  { re: /(^|[^+\w])\+([^+\s][^+\n]*?)\+(?![+\w])/g, label: "moderate emphasis", full: '(text)[emphasis:"moderate"]' },
  { re: /(^|[^~\w])~([^~\s][^~\n]*?)~(?![~\w])/g, label: "no emphasis", full: '(text)[emphasis:"none"]' },
  { re: /(^|[^-\w])-([^-\s]|[^-\s][^-\n]*?[^-\s])-(?![-\w])/g, label: "reduced emphasis", full: '(text)[emphasis:"reduced"]' },
  { re: /\[(\d+(?:\.\d+)?(?:ms|s))\]/g, label: "pause", full: '[break:"time"]' },
];

export class SmdInlayHintsProvider implements vscode.InlayHintsProvider {
  provideInlayHints(doc: vscode.TextDocument, range: vscode.Range): vscode.InlayHint[] {
    if (!vscode.workspace.getConfiguration("speechmarkdown").get<boolean>("inlayHints.enabled", true)) return [];
    const hints: vscode.InlayHint[] = [];
    for (let line = range.start.line; line <= range.end.line && line < doc.lineCount; line++) {
      const text = doc.lineAt(line).text;
      SHORT_FORMS.forEach(f => {
        f.re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = f.re.exec(text))) {
          const hint = new vscode.InlayHint(new vscode.Position(line, m.index + m[0].length), f.label);
          hint.paddingLeft = true;
          hint.tooltip = `Short form of ${f.full}`;
          hints.push(hint);
        }
      });
    }
    return hints;
  }
}

export function audioTagHover(content: string): vscode.Hover | null {
  const tag = content.trim();
  if (BREAK_SHORT.test(tag)) {
    const sec = /ms$/.test(tag) ? parseFloat(tag) / 1000 : parseFloat(tag);
    const eleven = provider() === "elevenlabs" && usesAudioTags(elevenLabsModel())
      ? `\n\nWith ElevenLabs \`${elevenLabsModel()}\` it is spoken as \`[${sec >= 1 ? "long pause" : sec >= 0.7 ? "pause" : "short pause"}]\`.` : "";
    return new vscode.Hover(new vscode.MarkdownString(`**pause ${tag}**  \n\nShort form of \`[break:"${tag}"]\`.${eleven}`));
  }
  if (classifyBracket(content, "") !== "audioTag") return null;
  const pause = pauseTag(tag);
  if (pause) {
    const p = provider();
    const how = p !== "elevenlabs"
      ? `With "${providerLabel()}" it becomes \`[break:"${pause.strength}"]\` (about ${pause.seconds} s).`
      : usesAudioTags(elevenLabsModel())
        ? `Native audio tag of ElevenLabs \`${elevenLabsModel()}\`, sent unchanged.`
        : `With ElevenLabs \`${elevenLabsModel()}\` it becomes \`<break time="${pause.seconds}s"/>\`.`;
    return new vscode.Hover(new vscode.MarkdownString(
      `**[${tag}]** — pause, converted for every provider  \n\n${how}  \n\nSpeech Markdown equivalents: \`[break:"${pause.strength}"]\`, \`[${pause.seconds}s]\`.`));
  }
  const known = audioTags.find(t => t.tag === tag);
  const md = new vscode.MarkdownString(
    `**[${tag}]** — ElevenLabs audio tag${known ? `: ${known.description}` : ""}  \n\n` +
    "Only has an effect with ElevenLabs model `eleven_v3`. Other providers ignore it.");
  return new vscode.Hover(md);
}

export function audioTagCompletions(closed = false): vscode.CompletionItem[] {
  return audioTags.map(t => {
    const item = new vscode.CompletionItem(t.tag, vscode.CompletionItemKind.Event);
    item.insertText = closed ? t.tag : t.tag + "]";
    item.detail = PAUSE_TAGS[t.tag] ? "Pause (converted for every provider)" : "ElevenLabs audio tag (eleven_v3)";
    item.documentation = t.description;
    return item;
  });
}

export function registerLanguageFeatures(context: vscode.ExtensionContext): SpeechMarkdownApi {
  const collection = vscode.languages.createDiagnosticCollection("speechmarkdown");
  const refresh = (doc: vscode.TextDocument) => {
    if (doc.languageId !== "speechmarkdown") return;
    const enabled = vscode.workspace.getConfiguration("speechmarkdown").get<boolean>("diagnostics.enabled", true);
    collection.set(doc.uri, enabled ? computeDiagnostics(doc) : []);
  };
  vscode.workspace.textDocuments.forEach(refresh);
  context.subscriptions.push(
    collection,
    vscode.workspace.onDidOpenTextDocument(refresh),
    vscode.workspace.onDidChangeTextDocument(e => refresh(e.document)),
    vscode.workspace.onDidCloseTextDocument(doc => collection.delete(doc.uri)),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration("speechmarkdown")) vscode.workspace.textDocuments.forEach(refresh);
    }),
    vscode.languages.registerInlayHintsProvider("speechmarkdown", new SmdInlayHintsProvider())
  );
  return {
    setActiveProvider(info: ActiveProvider | undefined): void {
      activeProvider = info;
      vscode.workspace.textDocuments.forEach(refresh);
    },
  };
}
