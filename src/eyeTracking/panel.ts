import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Predictor, extractStory, completePhrase, sentenceStart } from './prediction';
import { TAGS, CATEGORIES, findTag, applyTag, stripAllTags, splitSegments, Engine } from './tags';
import { Profile, Provider, elevenLabsModel, CredentialsError } from '../tts/tts';
import { Voices } from '../tts/voices';
import { ActiveProvider } from '../languageFeatures';
import { providerInfo } from '../tts/providers';
import { audioMime } from '../tts/audio';
import { isTextTarget } from './target';
import { GazeBridge, GazeSample } from './gazeBridge';
import { play as playFile } from 'sound-play';

const okDoc = (d: vscode.TextDocument): boolean =>
  isTextTarget({ scheme: d.uri.scheme, languageId: d.languageId, fileName: d.fileName });
const okEd = (e: vscode.TextEditor | undefined): e is vscode.TextEditor => !!e && okDoc(e.document);

/** Prefix of commands and settings. */
export const NS = 'speechmarkdown.eyeTracking';

/** Which tag notation the provider understands: ElevenLabs audio tags, Speech Markdown (via SSML) or none. */
const tagNotation = (p: Provider): Engine | 'none' =>
  p === 'elevenlabs' ? 'elevenlabs' : providerInfo(p).ssml ? 'smd' : 'none';

const WORD_AT_END = /[\p{L}\p{N}-]+$/u;
const PUNCT = /^[.,!?;:]$/;
const SENTENCE_END = /[.!?]\s+$|\n\s*$/;

interface Stats { clicks: number; chars: number; accepted: number; }

class Panel implements vscode.WebviewViewProvider, vscode.InlineCompletionItemProvider {
  private view?: vscode.WebviewView;
  private lastEditor?: vscode.TextEditor;
  private predictor = new Predictor();
  private phrases: string[] = [];
  private stats: Stats;
  private pushTimer?: NodeJS.Timeout;
  private storyCache?: { key: string; words: string[] };
  private playId = 0;
  private decos: Record<string, vscode.TextEditorDecorationType>;

  /** Gaze bridge for dwell selection (gaze points from the Tobii eye tracker). */
  private bridge: GazeBridge;

  /** Time of the last gaze point sent to the panel (limits the messages to about 50 per second). */
  private lastGazePost = 0;

  /** Last generated audio, in case the panel may not play it (fallback playback via Windows). */
  private lastAudio: { id: number; parts: { label: string; bytes: Uint8Array }[] } = { id: 0, parts: [] };

  constructor(private ctx: vscode.ExtensionContext, private voices: Voices, private onProvider: (info: ActiveProvider) => void) {
    this.stats = ctx.globalState.get<Stats>('stats', { clicks: 0, chars: 0, accepted: 0 });
    this.lastEditor = okEd(vscode.window.activeTextEditor) ? vscode.window.activeTextEditor : undefined;

    const read = (f: string) => fs.readFileSync(path.join(ctx.extensionPath, 'data', 'eyeTracking', f), 'utf8');
    this.predictor.loadWords(read('de_words.txt'));
    this.phrases = this.predictor.loadPhrases(read('de_phrases.txt'));
    this.predictor.importState(ctx.globalState.get('predictor'));

    this.decos = {
      dim: vscode.window.createTextEditorDecorationType({ opacity: '0.45' }),
      wrapped: vscode.window.createTextEditorDecorationType({
        backgroundColor: 'rgba(255,179,71,0.22)', borderRadius: '4px',
      }),
      chip: vscode.window.createTextEditorDecorationType({
        backgroundColor: 'rgba(47,208,181,0.28)', borderRadius: '4px', fontWeight: 'bold',
      }),
      speaker: vscode.window.createTextEditorDecorationType({
        backgroundColor: 'rgba(140,120,255,0.30)', borderRadius: '4px', fontWeight: 'bold',
      }),
    };

    ctx.subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor(e => { if (okEd(e)) { this.lastEditor = e; } this.decorate(); this.push(); }),
      vscode.window.onDidChangeTextEditorSelection(() => this.push()),
      vscode.workspace.onDidChangeTextDocument(e => {
        if (e.document === this.editor()?.document) { this.decorate(); this.push(); }
      }),
      vscode.workspace.onDidChangeConfiguration(e => {
        if (e.affectsConfiguration(NS) || e.affectsConfiguration('speechmarkdown.quotas')) { this.push(); }
        if (e.affectsConfiguration(`${NS}.dwell`)) { this.postDwellConfig(); this.updateBridge(); }
        if (e.affectsConfiguration(`${NS}.layout`)) { this.post({ type: 'layout', layout: this.cfg().get<string>('layout', 'standard') }); }
      }),
    );
    voices.onDidChange(() => { this.pushNow(); this.announceProvider(); });
    this.decorate();
    this.announceProvider();

    // Dwell selection: only pass gaze points on while VS Code is in the foreground. Otherwise looking at
    // the panel's position would type even when another program lies on top of it.
    this.bridge = new GazeBridge(path.join(ctx.extensionPath, 'bridge', 'gazeBridge.ps1'));
    ctx.subscriptions.push(
      this.bridge,
      this.bridge.onSample(s => this.onGaze(s)),
      this.bridge.onStatus(s => this.status(s.text, s.ok ? 'ok' : 'err')),
      // Window loses focus: pause dwelling. When it gets focus back (e.g. after waking from
      // sleep mode), restart a stopped bridge right away.
      vscode.window.onDidChangeWindowState(w => { if (!w.focused) { this.post({ type: 'gazeLost' }); } else { this.bridge.ensureRunning(); } }),
    );
  }



  // ---------- Dwell selection (gaze bridge) ----------

  /** Settings of dwell selection. */
  private dwellConfig() {
    const c = this.cfg();
    return {
      enabled: c.get<boolean>('dwell.enabled', false),
      ms: c.get<number>('dwell.time', 800),
      showGaze: c.get<boolean>('dwell.showGazePoint', true),
      wink: c.get<boolean>('dwell.winkAlternative', true),
    };
  }

  private postDwellConfig(): void { this.post({ type: 'dwellConfig', dwell: this.dwellConfig() }); }

  /** Start the bridge when dwell selection is on and the panel is visible, otherwise stop it (saves CPU). */
  private updateBridge(): void {
    if (this.dwellConfig().enabled && this.view?.visible) {
      this.bridge.start(this.cfg().get<string>('dwell.dllDirectory', ''));
    } else {
      this.bridge.stop();
      this.post({ type: 'gazeLost' });
    }
  }

  /** Pass a gaze point to the panel (at most about every 20 ms, only while VS Code is in the foreground). */
  private onGaze(s: GazeSample): void {
    if (!this.view?.visible || !vscode.window.state.focused) { return; }
    if (s.t - this.lastGazePost < 20) { return; }

    this.lastGazePost = s.t;
    this.post({ type: 'gaze', x: s.x, y: s.y, v: s.valid, t: s.t, w: s.rightOnly });
  }

  /**
   * Fallback playback: the panel may only play sound after a real click. If a key triggers by dwelling,
   * playback there may be blocked. Then the extension plays the same parts directly via Windows.
   */
  private async playFallback(): Promise<void> {
    const { id, parts } = this.lastAudio;
    const dir = path.join(this.ctx.globalStorageUri.fsPath, 'playback');
    fs.mkdirSync(dir, { recursive: true });

    for (let i = 0; i < parts.length; i++) {
      // "Stop" or a new playback ends the sequence (the part currently playing finishes)
      if (id !== this.playId) { return; }

      const file = path.join(dir, `part${i}${audioMime(parts[i].bytes) === 'audio/wav' ? '.wav' : '.mp3'}`);
      fs.writeFileSync(file, parts[i].bytes);
      this.status(vscode.l10n.t('Playing: {0}', parts[i].label));
      await playFile(file);
    }

    if (id === this.playId) { this.status(vscode.l10n.t('Done')); }
  }

  /** Tell the diagnostics which voice speaks: squiggles like "ElevenLabs tag has no effect here" follow the active profile. */
  private announceProvider(): void {
    const p = this.profile();
    if (!p) { return; }
    this.onProvider({
      id: p.provider,
      label: p.label,
      model: p.provider === 'elevenlabs' ? elevenLabsModel() : undefined,
      ssml: tagNotation(p.provider) !== 'none', // ElevenLabs: Speech Markdown is converted for the audio tag engine
    });
  }

  // ---------- Basics ----------
  private cfg() { return vscode.workspace.getConfiguration(NS); }

  private get tts() { return this.voices.tts; }
  profiles(): Profile[] { return this.voices.profiles(); }
  profile(id?: string): Profile { return this.voices.profile(id); }

  /** The webview has the focus, so we remember the last active editor. */
  editor(): vscode.TextEditor | undefined {
    const vis = vscode.window.visibleTextEditors;
    if (this.lastEditor && vis.includes(this.lastEditor) && okDoc(this.lastEditor.document)) { return this.lastEditor; }
    const active = vscode.window.activeTextEditor;
    if (okEd(active)) { return active; }
    return vis.find(okEd);
  }

  async ensureEditor(): Promise<vscode.TextEditor> {
    let ed = this.editor();
    if (!ed) {
      const doc = await vscode.workspace.openTextDocument({ content: '', language: 'speechmarkdown' });
      ed = await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preserveFocus: false });
      this.lastEditor = ed;
    }
    return ed;
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const root = vscode.Uri.joinPath(this.ctx.extensionUri, 'media', 'eyeTracking');
    view.webview.options = { enableScripts: true, localResourceRoots: [root] };
    const nonce = [...Array(24)].map(() => Math.random().toString(36)[2]).join('');
    const css = view.webview.asWebviewUri(vscode.Uri.joinPath(root, 'main.css'));
    const js = view.webview.asWebviewUri(vscode.Uri.joinPath(root, 'main.js'));
    const dwellJs = view.webview.asWebviewUri(vscode.Uri.joinPath(root, 'dwell.js'));
    // Send the translations right away so the panel appears in the right language on its first paint
    const i18n = JSON.stringify(vscode.l10n.bundle ?? {}).replace(/</g, '\\u003c');
    view.webview.html = `<!DOCTYPE html><html lang="${vscode.env.language}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource}; script-src 'nonce-${nonce}'; media-src data:;">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${css}"><title>${vscode.l10n.t('Eye Tracking')}</title></head>
<body><script type="application/json" id="i18n">${i18n}</script><div id="app"></div><script nonce="${nonce}" src="${dwellJs}"></script><script nonce="${nonce}" src="${js}"></script></body></html>`;
    view.onDidChangeVisibility(() => { if (view.visible) { this.postInit(); this.pushNow(); } this.updateBridge(); });
    view.onDidDispose(() => { this.view = undefined; this.updateBridge(); });
    view.webview.onDidReceiveMessage(m => this.onMessage(m).catch(e => {
      this.status(String(e?.message ?? e), 'err');
      // Credentials wrong or missing: also show a message with the "Change credentials" button
      if (e instanceof CredentialsError) { void this.voices.showError(e); }
    }));
    this.updateBridge();
  }

  private post(msg: unknown): void { void this.view?.webview.postMessage(msg); }
  private status(text: string, kind: 'ok' | 'warn' | 'err' = 'ok'): void { this.post({ type: 'status', text, kind }); }

  // ---------- Context at the cursor ----------
  private lineBefore(doc: vscode.TextDocument, p: vscode.Position): string {
    return doc.lineAt(p.line).text.slice(0, p.character);
  }

  private wordContext(doc: vscode.TextDocument, p: vscode.Position): { prefix: string; prev?: string } {
    const line = this.lineBefore(doc, p);
    const prefix = line.match(WORD_AT_END)?.[0] ?? '';
    const before = line.slice(0, line.length - prefix.length);
    const prev = before.match(/([\p{L}]+)[\s]+$/u)?.[1];
    return { prefix, prev };
  }

  private autoCap(doc: vscode.TextDocument, p: vscode.Position): boolean {
    const off = doc.offsetAt(p);
    const start = Math.max(0, off - 200);
    const tail = doc.getText(new vscode.Range(doc.positionAt(start), doc.positionAt(off)));
    if (start === 0 && tail.trim() === '') { return true; }
    return SENTENCE_END.test(tail) || /^@[\p{L}\p{N}_-]+:\s$/mu.test(tail.slice(tail.lastIndexOf('\n') + 1));
  }

  private paragraphAt(text: string, off: number): { start: number; end: number } {
    let start = 0;
    const re = /\r?\n[ \t]*\r?\n/g; // also handle Windows line endings (CRLF)
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const end = m.index;
      if (off <= end) { return { start, end }; }
      start = m.index + m[0].length;
    }
    return { start, end: text.length };
  }

  private sentenceAt(text: string, off: number): { start: number; end: number } | undefined {
    const para = this.paragraphAt(text, off);
    const body = text.slice(para.start, para.end);
    const re = /[^.!?]+(?:[.!?]+|$)\s*/g;
    let m: RegExpExecArray | null;
    let last: { start: number; end: number } | undefined;
    while ((m = re.exec(body)) && m[0].length > 0) {
      const s = para.start + m.index;
      const e = s + m[0].length;
      const cur = { start: s, end: s + m[0].trimEnd().length };
      last = cur;
      if (off <= e) { return cur; }
    }
    return last;
  }

  private sentenceTokens(ed: vscode.TextEditor): { text: string; start: number; end: number }[] {
    const text = ed.document.getText();
    const s = this.sentenceAt(text, ed.document.offsetAt(ed.selection.active));
    if (!s) { return []; }
    const out: { text: string; start: number; end: number }[] = [];
    const re = /\S+/g;
    const body = text.slice(s.start, s.end);
    let m: RegExpExecArray | null;
    while ((m = re.exec(body))) { out.push({ text: m[0], start: s.start + m.index, end: s.start + m.index + m[0].length }); }
    return out;
  }

  // ---------- State to the webview ----------
  push(): void {
    if (this.pushTimer) { clearTimeout(this.pushTimer); }
    this.pushTimer = setTimeout(() => this.pushNow(), 40);
  }

  /** Nouns and names of the story in the current document (cached per document version). */
  private storyWords(ed: vscode.TextEditor, prefix: string): string[] {
    const doc = ed.document;
    const key = `${doc.uri.toString()}#${doc.version}#${prefix.length}`;
    if (this.storyCache?.key === key) { return this.storyCache.words; }
    const off = doc.offsetAt(ed.selection.active);
    const words = extractStory(doc.getText(), prefix ? off : undefined);
    this.storyCache = { key, words };
    return words;
  }

  private pushNow(): void {
    if (!this.view) { return; }
    const ed = this.editor();
    let suggestions: string[] = [];
    let story: string[] = [];
    let autoCap = true;
    let tokens: { text: string; start: number; end: number }[] = [];
    if (ed) {
      const { prefix, prev } = this.wordContext(ed.document, ed.selection.active);
      autoCap = this.autoCap(ed.document, ed.selection.active);
      const words = this.storyWords(ed, prefix);
      this.predictor.registerStory(words);
      const p = prefix.toLowerCase();
      story = words.filter(w => w.toLowerCase().startsWith(p) && w.toLowerCase() !== p).slice(0, 5);
      suggestions = this.predictor.suggest(prefix, prev, 6);
      const cap = prefix ? /^\p{Lu}/u.test(prefix) : autoCap;
      if (cap) { suggestions = suggestions.map(s => s.charAt(0).toUpperCase() + s.slice(1)); }
      tokens = this.sentenceTokens(ed);
    }
    // Quota only for providers with a limit (limit null = unlimited, e.g. SAPI)
    const quota: Record<string, { label: string; used: number; limit: number | null }> = {};
    for (const p of new Set(this.profiles().map(pr => pr.provider))) {
      const limit = this.tts.limit(p);
      quota[p] = { label: this.tts.label(p), used: this.tts.used(p), limit: Number.isFinite(limit) ? limit : null };
    }
    const { clicks, chars } = this.stats;
    this.post({
      type: 'state',
      suggestions, story, autoCap, tokens,
      hasEditor: !!ed,
      docName: ed ? path.basename(ed.document.fileName) : '',
      profiles: this.profiles().map(pr => ({ ...pr, providerLabel: this.tts.label(pr.provider), notation: tagNotation(pr.provider) })),
      activeId: this.profile().id,
      prevId: this.voices.prevId,
      quota,
      ksr: chars > 20 ? Math.round(((chars - clicks) / chars) * 100) : null,
    });
  }

  private postInit(): void {
    this.post({
      type: 'init',
      phrases: this.phrases,
      tags: TAGS.map(t => ({ ...t, label: vscode.l10n.t(t.label) })),
      categories: CATEGORIES.map(c => ({ ...c, label: vscode.l10n.t(c.label) })),
      lang: vscode.env.language,
      speakers: this.cfg().get<Record<string, string>>('speakers', {}),
      dwell: this.dwellConfig(),
      layout: this.cfg().get<string>('layout', 'standard'),
    });
  }

  // ---------- Messages from the webview ----------
  private async onMessage(m: any): Promise<void> {
    switch (m.type) {
      case 'ready': this.postInit(); this.pushNow(); return;
      case 'key': return this.onKey(String(m.text), !!m.shift);
      case 'enter': this.click(1); return this.typeText(await this.ensureEditor(), '\n');
      case 'backspace': return this.backspace(false);
      case 'deleteWord': return this.backspace(true);
      case 'accept': return this.accept(String(m.text));
      case 'phrase': return this.phrase(String(m.text));
      case 'undo': return this.undo();
      case 'speak': return this.speak(m.scope);
      case 'stop': this.playId++; this.post({ type: 'stop' }); return;
      case 'profile': return this.setProfile(String(m.id));
      case 'compare': return this.compare();
      case 'tag': return this.tag(String(m.tagId), m.start, m.end);
      case 'clearTags': return this.clearTags(m.start, m.end);
      case 'export': await vscode.commands.executeCommand(`${NS}.exportAudio`); return;
      case 'newDoc': return this.newDocument();
      case 'addVoice': await this.voices.chooseVoice(undefined, true); return;
      case 'removeVoice': return this.voices.removeVoice();
      case 'setCredentials': await this.voices.setCredentials(); return;
      case 'focus': await this.focusEditor(); return;
      case 'audioBlocked': return this.playFallback();
    }
  }

  private click(chars = 0): void {
    this.stats.clicks++;
    this.stats.chars += chars;
    void this.ctx.globalState.update('stats', this.stats);
  }

  private async typeText(ed: vscode.TextEditor, text: string, deleteBefore = 0): Promise<void> {
    const sel = ed.selection;
    let start = sel.start;
    if (sel.isEmpty && deleteBefore > 0) {
      start = ed.document.positionAt(Math.max(0, ed.document.offsetAt(sel.start) - deleteBefore));
    }
    await ed.edit(b => b.replace(new vscode.Range(start, sel.end), text), { undoStopBefore: false, undoStopAfter: false });
  }

  private learnCurrent(ed: vscode.TextEditor): void {
    const { prefix, prev } = this.wordContext(ed.document, ed.selection.active);
    if (prefix) {
      this.predictor.learn(prefix, prev);
      void this.ctx.globalState.update('predictor', this.predictor.exportState());
    }
  }

  private async onKey(raw: string, shift: boolean): Promise<void> {
    const ed = await this.ensureEditor();
    let t = raw;
    let del = 0;
    const isLetter = /^\p{L}$/u.test(t);
    if (isLetter) {
      t = t === 'ß' ? t : (shift || this.autoCap(ed.document, ed.selection.active) ? t.toUpperCase() : t.toLowerCase());
    } else {
      this.learnCurrent(ed);
      const auto = this.cfg().get<boolean>('autoSpace', true);
      if (PUNCT.test(t)) {
        if (this.lineBefore(ed.document, ed.selection.active).endsWith(' ')) { del = 1; }
        if (auto) { t += ' '; }
      }
    }
    this.stats.clicks++;
    this.stats.chars += t.length - del;
    void this.ctx.globalState.update('stats', this.stats);
    await this.typeText(ed, t, del);
  }

  private async backspace(word: boolean): Promise<void> {
    const ed = await this.ensureEditor();
    this.stats.clicks++;
    void this.ctx.globalState.update('stats', this.stats);
    if (!ed.selection.isEmpty) { await this.typeText(ed, ''); return; }
    let n = 1;
    if (word) {
      const line = this.lineBefore(ed.document, ed.selection.active);
      n = line.match(/[\p{L}\p{N}-]+\s*$|[^\p{L}\p{N}\s]+\s*$|\s+$/u)?.[0].length ?? 1;
    }
    await this.typeText(ed, '', n);
  }

  private async accept(word: string): Promise<void> {
    const ed = await this.ensureEditor();
    const { prefix, prev } = this.wordContext(ed.document, ed.selection.active);
    const auto = this.cfg().get<boolean>('autoSpace', true);
    const out = word + (auto ? ' ' : '');
    this.predictor.learn(word, prev);
    void this.ctx.globalState.update('predictor', this.predictor.exportState());
    this.stats.clicks++;
    this.stats.accepted++;
    this.stats.chars += out.length - prefix.length;
    void this.ctx.globalState.update('stats', this.stats);
    await this.typeText(ed, out, prefix.length);
  }

  private async phrase(text: string): Promise<void> {
    const ed = await this.ensureEditor();
    this.stats.clicks++;
    this.stats.chars += text.length + 1;
    void this.ctx.globalState.update('stats', this.stats);
    const needSpace = /[^\s]$/.test(this.lineBefore(ed.document, ed.selection.active));
    await this.typeText(ed, (needSpace ? ' ' : '') + text + ' ');
  }

  /** Focus back to the editor so the Windows on-screen keyboard types there and not into the panel. */
  private async focusEditor(): Promise<boolean> {
    const ed = this.editor();
    if (!ed) { return false; }
    await vscode.window.showTextDocument(ed.document, { viewColumn: ed.viewColumn, preserveFocus: false });
    return true;
  }

  private async undo(): Promise<void> {
    if (await this.focusEditor()) { await vscode.commands.executeCommand('undo'); }
  }

  // ---------- Ghost text in the editor (for the Windows on-screen keyboard) ----------
  provideInlineCompletionItems(doc: vscode.TextDocument, pos: vscode.Position): vscode.InlineCompletionItem[] {
    if (!okDoc(doc) || !this.cfg().get<boolean>('inlineSuggestions', true)) { return []; }
    const line = this.lineBefore(doc, pos);
    const here = new vscode.Range(pos, pos);

    const spk = line.match(/^@([\p{L}\p{N}_-]*)$/u);
    if (spk) {
      const typed = spk[1].toLowerCase();
      const names = new Set(Object.keys(this.cfg().get<Record<string, string>>('speakers', {})));
      for (const m of doc.getText().matchAll(/^@([\p{L}\p{N}_-]+):/gmu)) { names.add(m[1]); }
      const name = [...names].find(n => n.toLowerCase().startsWith(typed) && n.length > typed.length);
      return name ? [new vscode.InlineCompletionItem(spk[1] + name.slice(typed.length) + ': ',
        new vscode.Range(pos.translate(0, -spk[1].length), pos))] : [];
    }

    const rest = completePhrase(this.phrases, sentenceStart(line));
    if (rest) {
      const item = new vscode.InlineCompletionItem(rest + ' ', here);
      item.command = { command: `${NS}.inlineAccepted`, title: '', arguments: [] };
      return [item];
    }

    const { prefix, prev } = this.wordContext(doc, pos);
    if (!prefix && (!prev || !/\s$/.test(line))) { return []; }
    let word = this.predictor.suggest(prefix, prev, 1)[0];
    if (!word || word.toLowerCase() === prefix.toLowerCase()) { return []; }
    if (prefix ? /^\p{Lu}/u.test(prefix) : this.autoCap(doc, pos)) { word = word.charAt(0).toUpperCase() + word.slice(1); }
    const out = prefix + word.slice(prefix.length) + (this.cfg().get<boolean>('autoSpace', true) ? ' ' : '');
    const item = new vscode.InlineCompletionItem(out, new vscode.Range(pos.translate(0, -prefix.length), pos));
    item.command = { command: `${NS}.inlineAccepted`, title: '', arguments: [word, prev] };
    return [item];
  }

  inlineAccepted(word?: string, prev?: string): void {
    if (word) {
      this.predictor.learn(word, prev);
      void this.ctx.globalState.update('predictor', this.predictor.exportState());
    }
    this.stats.clicks++;
    this.stats.accepted++;
    void this.ctx.globalState.update('stats', this.stats);
  }

  // ---------- Tags ----------
  private async tag(id: string, start?: number, end?: number): Promise<void> {
    const tag = findTag(id);
    if (!tag) { return; }
    const ed = await this.ensureEditor();
    const active = this.profile();
    if (tag.engine !== tagNotation(active.provider)) {
      const needs = tag.engine === 'elevenlabs' ? 'ElevenLabs' : vscode.l10n.t('providers with SSML (e.g. SAPI, Wit.ai, Azure)');
      this.status(vscode.l10n.t('"{0}" only works with {1}, not with {2}. Switch voice?', vscode.l10n.t(tag.label), needs, this.tts.label(active.provider)), 'warn');
      return;
    }
    const doc = ed.document;
    let range: vscode.Range;
    if (typeof start === 'number' && typeof end === 'number') {
      range = new vscode.Range(doc.positionAt(start), doc.positionAt(end));
    } else if (!ed.selection.isEmpty) {
      range = ed.selection;
    } else {
      range = new vscode.Range(ed.selection.active, ed.selection.active);
    }
    const text = doc.getText(range);
    if (tag.needsText && !text.trim()) {
      this.status(vscode.l10n.t('Select words in the word strip first.'), 'warn');
      return;
    }
    const insertOnly = !tag.template.includes('{t}');
    const out = applyTag(tag, text);
    await ed.edit(
      b => (insertOnly ? b.insert(range.end, ' ' + out.trimStart()) : b.replace(range, out)),
      { undoStopBefore: true, undoStopAfter: true });
    this.stats.clicks++;
    void this.ctx.globalState.update('stats', this.stats);
    this.status(vscode.l10n.t('"{0}" applied.', vscode.l10n.t(tag.label)));
  }

  private async clearTags(start?: number, end?: number): Promise<void> {
    const ed = await this.ensureEditor();
    if (typeof start !== 'number' || typeof end !== 'number') { return; }
    const range = new vscode.Range(ed.document.positionAt(start), ed.document.positionAt(end));
    const text = ed.document.getText(range);
    const clean = stripAllTags(text);
    if (clean === text) { this.status(vscode.l10n.t('No tags in the selection.'), 'warn'); return; }
    await ed.edit(b => b.replace(range, clean), { undoStopBefore: true, undoStopAfter: true });
    this.status(vscode.l10n.t('Tags removed.'));
  }

  // ---------- Profiles, speaking ----------
  private async setProfile(id: string): Promise<void> {
    if (await this.voices.setActive(id)) { await this.speak('sentence'); } // preview right away with the new voice
  }

  private textFor(scope: string): string {
    const ed = this.editor();
    if (!ed) { return ''; }
    const doc = ed.document;
    const text = doc.getText();
    const off = doc.offsetAt(ed.selection.active);
    if (!ed.selection.isEmpty && scope !== 'all') { return doc.getText(ed.selection); }
    if (scope === 'all') { return text; }
    if (scope === 'paragraph') { const p = this.paragraphAt(text, off); return text.slice(p.start, p.end); }
    const s = this.sentenceAt(text, off);
    return s ? text.slice(s.start, s.end) : '';
  }

  private speakerProfile(name?: string): Profile {
    const map = this.cfg().get<Record<string, string>>('speakers', {});
    return this.profile(name ? map[name] : undefined);
  }

  private async play(items: { profile: Profile; text: string; label: string }[], checkQuota: boolean): Promise<void> {
    const id = ++this.playId;
    if (checkQuota) {
      for (const [prov, n] of this.tts.uncachedChars(items)) {
        if (this.tts.used(prov) + n > this.tts.limit(prov)) {
          this.status(vscode.l10n.t('{0} quota is not enough ({1} characters needed). Choose another voice.', this.tts.label(prov), n), 'err');
          return;
        }
      }
    }
    this.status(vscode.l10n.t('Generating audio …'), 'ok');
    const parts: { label: string; bytes: Uint8Array }[] = [];
    let used = 0;
    for (const it of items) {
      const r = await this.tts.synth(it.profile, it.text);
      if (id !== this.playId) { return; }
      used += r.chars;
      parts.push({ label: it.label, bytes: r.bytes });
    }
    // Send the parts one by one: the webview decodes them separately and plays them without gaps. It sets the
    // status ("Playing …", "Done", errors) itself, only once playback really runs.
    this.lastAudio = { id, parts };
    const out = parts.map(p => ({ label: p.label, b64: Buffer.from(p.bytes).toString('base64'), mime: audioMime(p.bytes) }));
    this.post({ type: 'play', items: out, note: used ? vscode.l10n.t('{0} characters used', used) : vscode.l10n.t('from cache, nothing used') });
    this.pushNow();
  }

  private async speak(scope: string): Promise<void> {
    await this.ensureEditor();
    const text = this.textFor(scope);
    if (!text.trim()) { this.status(vscode.l10n.t('No text to speak.'), 'warn'); return; }
    const active = this.profile();
    const segs = splitSegments(text);
    const items = segs.map(s => ({
      profile: scope === 'all' ? this.speakerProfile(s.speaker) : active,
      text: s.text,
      label: scope === 'all' ? (s.speaker ?? active.label) : active.label,
    }));
    await this.play(items, true);
  }

  private async compare(): Promise<void> {
    const text = this.textFor('sentence');
    if (!text.trim()) { this.status(vscode.l10n.t('No sentence to compare.'), 'warn'); return; }
    const a = this.profile();
    const b = this.profiles().find(p => p.id === this.voices.prevId) ?? this.profiles().find(p => p.id !== a.id);
    if (!b) { return; }
    const t = splitSegments(text).map(s => s.text).join(' ');
    await this.play([{ profile: b, text: t, label: `A: ${b.label}` }, { profile: a, text: t, label: `B: ${a.label}` }], true);
  }

  // ---------- Export ----------
  async exportAudio(): Promise<void> {
    const ed = this.editor();
    if (!ed) { vscode.window.showWarningMessage(vscode.l10n.t('No document open.')); return; }
    const segs = splitSegments(ed.document.getText());
    if (!segs.length) { vscode.window.showWarningMessage(vscode.l10n.t('The document is empty.')); return; }
    const items = segs.map(s => ({ profile: this.speakerProfile(s.speaker), text: s.text }));
    const need = this.tts.uncachedChars(items);
    const lacking = [...need].filter(([p, n]) => this.tts.used(p) + n > this.tts.limit(p));
    if (lacking.length) {
      const msg = lacking.map(([p, n]) => vscode.l10n.t('{0}: {1} characters needed, {2} left', this.tts.label(p), n, Math.max(0, this.tts.limit(p) - this.tts.used(p)))).join('; ');
      const tryAnyway = vscode.l10n.t('Try anyway');
      const pick = await vscode.window.showWarningMessage(vscode.l10n.t('Quota is not enough. {0}', msg), { modal: true }, tryAnyway);
      if (pick !== tryAnyway) { return; }
    }
    const chunks: Uint8Array[] = [];
    const ok = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Generating audio'), cancellable: true },
      async (progress, token) => {
        for (let i = 0; i < items.length; i++) {
          if (token.isCancellationRequested) { return false; }
          progress.report({ message: vscode.l10n.t('Paragraph {0} of {1}', i + 1, items.length), increment: 100 / items.length });
          chunks.push((await this.tts.synth(items[i].profile, items[i].text)).bytes);
        }
        return true;
      });
    if (!ok) { return; }
    const notMp3 = chunks.findIndex(c => audioMime(c) !== 'audio/mpeg');
    if (notMp3 >= 0) {
      vscode.window.showErrorMessage(vscode.l10n.t('Paragraph {0} ({1}) is not MP3 and cannot be exported.', notMp3 + 1, this.tts.label(items[notMp3].profile.provider)));
      return;
    }
    // Shared output folder of the Speech Markdown extension, otherwise next to the document
    const outDir = vscode.workspace.getConfiguration('speechmarkdown').get<string>('outputDir', '').trim().replace(/^~(?=$|[\/])/, os.homedir());
    const dir = outDir ||
      (ed.document.uri.scheme === 'file' ? path.dirname(ed.document.fileName) : path.join(os.homedir(), 'Documents', 'Speech Markdown'));
    fs.mkdirSync(dir, { recursive: true });
    const base = ed.document.uri.scheme === 'file' ? path.basename(ed.document.fileName, path.extname(ed.document.fileName)) : vscode.l10n.t('Speech output');
    const file = path.join(dir, `${base}.mp3`);
    fs.writeFileSync(file, Buffer.concat(chunks));
    this.pushNow();
    this.status(vscode.l10n.t('Exported: {0}', file));
    const act = await vscode.window.showInformationMessage(vscode.l10n.t('Audio saved: {0}', file), vscode.l10n.t('Open Folder'));
    if (act) { void vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(file)); }
  }

  // ---------- Statistics, lexicon ----------
  showStats(): void {
    const { clicks, chars, accepted } = this.stats;
    const ksr = chars ? Math.round(((chars - clicks) / chars) * 100) : 0;
    void vscode.window.showInformationMessage(vscode.l10n.t('Clicks: {0}, characters produced: {1}, accepted suggestions: {2}, keystroke saving (KSR): {3} %', clicks, chars, accepted, ksr), vscode.l10n.t('Reset'))
      .then(act => { if (act) { void this.resetStats(); } });
  }
  async resetStats(): Promise<void> {
    this.stats = { clicks: 0, chars: 0, accepted: 0 };
    await this.ctx.globalState.update('stats', this.stats);
    this.pushNow();
  }
  async importLexicon(): Promise<void> {
    const pick = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { Text: ['txt', 'md'] } });
    if (!pick) { return; }
    const n = this.predictor.learnText(fs.readFileSync(pick[0].fsPath, 'utf8'));
    await this.ctx.globalState.update('predictor', this.predictor.exportState());
    vscode.window.showInformationMessage(vscode.l10n.t('{0} words added to the lexicon.', n));
  }

  // ---------- Display of tags in the editor ----------
  decorate(): void {
    for (const ed of vscode.window.visibleTextEditors) {
      if (!okDoc(ed.document)) { continue; }
      const text = ed.document.getText();
      const pos = (i: number) => ed.document.positionAt(i);
      const dim: vscode.Range[] = [], wrapped: vscode.Range[] = [], chip: vscode.Range[] = [], speaker: vscode.Range[] = [];
      let m: RegExpExecArray | null;
      const wrapRe = /\(([^()\n]*)\)(\[[^\]\n]*\])/g;
      while ((m = wrapRe.exec(text))) {
        const s = m.index;
        dim.push(new vscode.Range(pos(s), pos(s + 1)));
        wrapped.push(new vscode.Range(pos(s + 1), pos(s + 1 + m[1].length)));
        dim.push(new vscode.Range(pos(s + 1 + m[1].length), pos(s + 2 + m[1].length)));
        chip.push(new vscode.Range(pos(s + 2 + m[1].length), pos(s + m[0].length)));
      }
      const loneRe = /(?<!\))\[[^\]\n]+\]/g;
      while ((m = loneRe.exec(text))) { chip.push(new vscode.Range(pos(m.index), pos(m.index + m[0].length))); }
      const spkRe = /^@[\p{L}\p{N}_-]+:/gmu;
      while ((m = spkRe.exec(text))) { speaker.push(new vscode.Range(pos(m.index), pos(m.index + m[0].length))); }
      ed.setDecorations(this.decos.dim, dim);
      ed.setDecorations(this.decos.wrapped, wrapped);
      ed.setDecorations(this.decos.chip, chip);
      ed.setDecorations(this.decos.speaker, speaker);
    }
  }

  async newDocument(): Promise<void> {
    const doc = await vscode.workspace.openTextDocument({ content: '', language: 'speechmarkdown' });
    this.lastEditor = await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preserveFocus: false });
    this.pushNow();
  }
}

/** Register panel, ghost text and commands of eye tracking. */
export function registerEyeTracking(ctx: vscode.ExtensionContext, voices: Voices, onProvider: (info: ActiveProvider) => void): void {
  const panel = new Panel(ctx, voices, onProvider);
  const reg = (id: string, fn: (...args: any[]) => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(`${NS}.${id}`, fn));
  ctx.subscriptions.push(
    vscode.window.registerWebviewViewProvider(`${NS}.panel`, panel, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.languages.registerInlineCompletionItemProvider(
      ['plaintext', 'markdown', 'speechmarkdown'].map(language => ({ language })), panel),
  );
  reg('inlineAccepted', (word?: string, prev?: string) => panel.inlineAccepted(word, prev));
  reg('showPanel', () => vscode.commands.executeCommand('workbench.view.extension.speechmarkdownEyeTracking'));
  reg('newDocument', () => panel.newDocument());
  reg('exportAudio', () => panel.exportAudio());
  reg('importLexicon', () => panel.importLexicon());
  reg('showStats', () => panel.showStats());
  reg('resetStats', () => panel.resetStats());
  reg('toggleLayout', () => {
    const cfg = vscode.workspace.getConfiguration(NS);
    return cfg.update('layout', cfg.get<string>('layout', 'standard') === 'spaced' ? 'standard' : 'spaced', vscode.ConfigurationTarget.Global);
  });
  reg('toggleDwell', () => {
    const cfg = vscode.workspace.getConfiguration(NS);
    return cfg.update('dwell.enabled', !cfg.get<boolean>('dwell.enabled', false), vscode.ConfigurationTarget.Global);
  });
}
