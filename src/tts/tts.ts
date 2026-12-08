import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import * as ttsWrapper from 'js-tts-wrapper';
import { toSsmlText, toElevenText, stripAllTags } from '../eyeTracking/tags';
import { PROVIDERS, providerInfo, missingFields, migrateKeys, explainLoadError, isAuthError, voiceLang, Credentials } from './providers';
import { audioMime, loadLame, wavToMp3 } from './audio';

/** Engine name from js-tts-wrapper, e.g. 'sapi', 'witai', 'elevenlabs' (see providers.ts). */
export type Provider = string;

export interface Profile {
  id: string;
  label: string;
  provider: Provider;
  voice: string;
  lang?: string;
}

export interface SynthResult { bytes: Uint8Array; cached: boolean; chars: number; }

export interface VoiceInfo { id: string; name: string; lang: string; gender?: string; }

const KEYS = 'speechmarkdown.credentials';
/** Credential fields whose setting in speechmarkdown.<provider>.* has a different name than in js-tts-wrapper. */
const SETTING_NAME: Record<string, string> = { 'google.keyFilename': 'keyFilePath', 'sherpaonnx.tokensPath': 'token' };
/** Hint to the command that stores credentials (for error messages). */
const setCredentialsHint = (): string => vscode.l10n.t('Caregiver: command "Speech Markdown: Set Credentials for Provider".');
/** Default limits of the free tiers of the two original providers. Other cloud providers: only if configured. */
const DEFAULT_QUOTA: Record<string, number> = { azure: 500000, elevenlabs: 10000 };
/** ElevenLabs model from the Speech Markdown settings (eleven_v3 understands audio tags). */
export const elevenLabsModel = (): string =>
  vscode.workspace.getConfiguration('speechmarkdown').get<string>('elevenlabs.model', 'eleven_v3');

const AUDIO_EXT: Record<string, string> = { 'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'audio/ogg': '.ogg' };

/**
 * Credentials are missing or were rejected by the provider. Whoever shows the error can offer the
 * "Change credentials" button (Voices.showError), because another attempt with the same data does not help.
 */
export class CredentialsError extends Error {
  constructor(message: string, readonly provider: string) { super(message); }
}

export class TtsService {
  private clients = new Map<string, any>();
  private sapiCultures?: Map<string, string>;

  constructor(private ctx: vscode.ExtensionContext) {}

  // ---------- Credentials: SecretStorage, settings speechmarkdown.<provider>.* as fallback ----------
  async getKeys(): Promise<Record<string, Credentials>> {
    const stored = await this.storedKeys();
    const cfg = vscode.workspace.getConfiguration('speechmarkdown');
    const out: Record<string, Credentials> = { ...stored };
    for (const p of PROVIDERS) {
      for (const f of p.fields) {
        if (out[p.id]?.[f.key]) { continue; }
        const v = cfg.get<string>(`${p.id}.${SETTING_NAME[`${p.id}.${f.key}`] ?? f.key}`)?.trim();
        if (v) { out[p.id] = { ...out[p.id], [f.key]: v }; }
      }
    }
    return out;
  }

  /** Only the credentials stored in SecretStorage. */
  private async storedKeys(): Promise<Record<string, Credentials>> {
    const raw = await this.ctx.secrets.get(KEYS);
    return raw ? migrateKeys(JSON.parse(raw)) : {};
  }

  async saveKeys(patch: Record<string, Credentials>): Promise<void> {
    const cur = await this.storedKeys();
    for (const [p, creds] of Object.entries(patch)) { cur[p] = { ...cur[p], ...creds }; }
    await this.ctx.secrets.store(KEYS, JSON.stringify(cur));
    this.clients.clear();
  }

  async hasKeys(p: Provider): Promise<boolean> {
    return missingFields(p, (await this.getKeys())[p]).length === 0;
  }

  // ---------- Quota (per month and provider) ----------
  private qKey(p: Provider): string {
    const d = new Date();
    return `quota:${p}:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  used(p: Provider): number { return this.ctx.globalState.get<number>(this.qKey(p), 0); }
  /** Monthly limit in characters; Infinity = no limit (local providers or nothing configured). */
  limit(p: Provider): number {
    if (providerInfo(p).local) { return Infinity; }
    const set = vscode.workspace.getConfiguration('speechmarkdown').get<Record<string, number>>('quotas', {})[p];
    if (typeof set === 'number' && set > 0) { return set; }
    return DEFAULT_QUOTA[p] ?? Infinity;
  }
  private async addUsed(p: Provider, n: number): Promise<void> {
    await this.ctx.globalState.update(this.qKey(p), this.used(p) + n);
  }

  /** Text as it goes to the provider (tags matching the engine). */
  prepare(profile: Profile, text: string): string {
    if (profile.provider === 'elevenlabs') { return toElevenText(text, elevenLabsModel()); }
    return providerInfo(profile.provider).ssml ? toSsmlText(text) : stripAllTags(text);
  }

  // ---------- Cache ----------
  private cacheBase(profile: Profile, prepared: string, raw = false): string {
    const model = elevenLabsModel();
    const h = crypto.createHash('sha1')
      .update([raw ? 'raw' : '', profile.provider, profile.voice, profile.provider === 'elevenlabs' ? model : '',
        profile.provider === 'sapi' ? `xml:lang=${profile.lang ?? 'de-DE'}` : '', prepared].join('|'))
      .digest('hex');
    return path.join(this.ctx.globalStorageUri.fsPath, 'cache', h);
  }
  private cached(profile: Profile, prepared: string, raw = false): string | undefined {
    const base = this.cacheBase(profile, prepared, raw);
    return Object.values(AUDIO_EXT).map(ext => base + ext).find(f => fs.existsSync(f));
  }

  /** raw: the text is already SSML (e.g. .ssml files) and goes to the provider unchanged. */
  async synth(profile: Profile, text: string, raw = false): Promise<SynthResult> {
    const prepared = (raw ? text : this.prepare(profile, text)).trim();
    if (!prepared) { throw new Error(vscode.l10n.t('No text to speak.')); }
    const hit = this.cached(profile, prepared, raw);
    if (hit) {
      return { bytes: fs.readFileSync(hit), cached: true, chars: 0 };
    }
    let bytes = profile.provider === 'elevenlabs' && !raw
      ? await this.synthEleven(profile, prepared)
      : await this.synthWrapper(profile, prepared, raw);
    // SAPI and others return WAV: always MP3 so cache, playback and export work the same way.
    if (audioMime(bytes) === 'audio/wav') {
      try { bytes = wavToMp3(bytes, loadLame(path.join(this.ctx.extensionPath, 'dist', 'lamejs', 'lame.min.js'))); }
      catch (e) { console.warn('Eye tracking: WAV stays WAV:', e); }
    }
    const file = this.cacheBase(profile, prepared, raw) + (AUDIO_EXT[audioMime(bytes)] ?? '.wav');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
    const chars = prepared.length;
    if (!providerInfo(profile.provider).local) { await this.addUsed(profile.provider, chars); }
    return { bytes, cached: false, chars };
  }

  /** Characters of these texts that are not cached yet (for the warning beforehand). Local providers do not count. */
  uncachedChars(items: { profile: Profile; text: string }[]): Map<Provider, number> {
    const sum = new Map<Provider, number>();
    for (const it of items) {
      if (providerInfo(it.profile.provider).local) { continue; }
      const prepared = this.prepare(it.profile, it.text).trim();
      if (!prepared || this.cached(it.profile, prepared)) { continue; }
      sum.set(it.profile.provider, (sum.get(it.profile.provider) ?? 0) + prepared.length);
    }
    return sum;
  }

  // ---------- All providers except ElevenLabs via js-tts-wrapper ----------
  private async client(p: Provider): Promise<any> {
    const creds = (await this.getKeys())[p] ?? {};
    const miss = missingFields(p, creds);
    if (miss.length) {
      throw new CredentialsError(vscode.l10n.t('Credentials for {0} are missing ({1}).', this.label(p), miss.map(f => vscode.l10n.t(f.label)).join(', ')) + ' ' + setCredentialsHint(), p);
    }
    const id = `${p}|${JSON.stringify(creds)}`;
    let client = this.clients.get(id);
    if (!client) {
      const mod: any = ttsWrapper;
      try { mod.SpeechMarkdown?.configureSpeechMarkdown?.({ enabled: true }); } catch { /* optional */ }
      // OpenAI: model from speechmarkdown.openai.model
      const model = p === 'openai' ? vscode.workspace.getConfiguration('speechmarkdown').get<string>('openai.model') : undefined;
      try { client = mod.createTTSClient(p, { ...creds, ...(model ? { model } : {}) }); }
      catch (e: any) { throw this.failure(p, String(e?.message ?? e)); }
      this.clients.set(id, client);
    }
    return client;
  }

  private async synthWrapper(profile: Profile, text: string, raw = false): Promise<Uint8Array> {
    const client = await this.client(profile.provider);
    try {
      if (profile.voice) { client.setVoice(profile.voice, profile.lang ?? 'de-DE'); }
      let input = text;
      // The wrapper converts Speech Markdown to SSML (only for providers with SSML, otherwise the tags are already removed).
      let useSpeechMarkdown = !raw && !!providerInfo(profile.provider).ssml;
      if (profile.provider === 'sapi' && !raw) {
        input = await this.sapiSsml(text, await this.sapiCulture(client, profile));
        useSpeechMarkdown = false;
      }
      const out = await client.synthToBytes(input, (raw ? { format: 'mp3', rawSSML: true } : { format: 'mp3', useSpeechMarkdown }) as any);
      const bytes = out instanceof Uint8Array ? out : new Uint8Array(out as ArrayBuffer);
      if (bytes.length < 1000) {
        throw new Error(vscode.l10n.t('The voice "{0}" returned no audio. With online voices (e.g. Edge via VoiceGarden) the service may be unreachable right now.', profile.label));
      }
      return bytes;
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      throw this.failure(profile.provider, msg);
    }
  }

  /**
   * Language under which the voice is registered in Windows. If xml:lang does not match, Windows silently picks another
   * voice (VoiceGarden registers its German Edge voices as en-US: with de-DE, Hedda would speak instead).
   */
  private async sapiCulture(client: any, profile: Profile): Promise<string> {
    if (!this.sapiCultures) {
      const list: any[] = await client.getVoices().catch(() => []);
      this.sapiCultures = new Map(list.map(v => [String(v.id), v.languageCodes?.[0]?.bcp47 ?? '']));
    }
    return this.sapiCultures.get(profile.voice) || profile.lang || 'de-DE';
  }

  /**
   * js-tts-wrapper always writes xml:lang="en" into the SSML for SAPI: German voices then read with English pronunciation.
   * The wrapper leaves SSML with a version attribute unchanged, so we build it here with the voice's language.
   */
  private async sapiSsml(text: string, lang: string): Promise<string> {
    const mod: any = ttsWrapper;
    const ssml: string = mod.SpeechMarkdown.isSpeechMarkdown(text)
      ? await mod.SpeechMarkdown.toSSML(text, 'microsoft-sapi')
      : `<speak>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</speak>`;
    // The wrapper passes the SSML in "…" to PowerShell and only escapes straight quotes. PowerShell however also ends the
    // string at „ “ ” ‟. As XML character references SAPI still reads them correctly.
    return ssml.replace(/^\s*<speak[^>]*>/, `<speak version="1.0" xml:lang="${lang}">`)
      .replace(/[“-‟]/g, c => `&#${c.charCodeAt(0)};`);
  }

  /**
   * Check the credentials with the provider (check function of js-tts-wrapper). Needed because some providers, e.g. Mistral,
   * have their voice list built in: otherwise a wrong key would only show up when speaking.
   * false means: rejected or service unreachable (this cannot be told apart here).
   */
  async checkKeys(p: Provider): Promise<boolean> {
    if (!providerInfo(p).fields.length) { return true; }
    // ElevenLabs additionally checks with a small test synthesis (costs characters of the quota). Not needed:
    // its voice list comes from the server anyway, so a wrong key already shows up there.
    if (p === 'elevenlabs') { return true; }
    try {
      const client = await this.client(p);
      return typeof client.checkCredentials !== 'function' || (await client.checkCredentials()) !== false;
    } catch { return false; }
  }

  /** Voices of a provider (for "Add Voice"). */
  async voices(p: Provider): Promise<VoiceInfo[]> {
    if (p === 'sapi') { this.sapiCultures = undefined; } // include newly installed voices
    const client = await this.client(p);
    try {
      const list: any[] = await client.getVoices();
      return list.map(v => {
        const id = String(v.id), name = String(v.name ?? v.id);
        return { id, name, lang: voiceLang(id, name, v.languageCodes?.[0]?.bcp47 ?? ''), gender: v.gender };
      });
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      throw this.failure(p, msg);
    }
  }

  // ---------- ElevenLabs via REST (model choice for audio tags) ----------
  private async synthEleven(profile: Profile, text: string): Promise<Uint8Array> {
    const key = (await this.getKeys()).elevenlabs?.apiKey;
    if (!key) {
      throw new CredentialsError(vscode.l10n.t('ElevenLabs API key is missing.') + ' ' + setCredentialsHint(), 'elevenlabs');
    }
    const model = elevenLabsModel();
    const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(profile.voice)}?output_format=mp3_44100_128`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: model }),
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 200);
      throw this.failure('elevenlabs', vscode.l10n.t('ElevenLabs error {0}: {1}', res.status, body));
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  label(p: Provider): string { return providerInfo(p).label; }

  /**
   * Make a provider's error message understandable: rejected credentials become a CredentialsError
   * (with a hint where to change them), a missing extra package is named, otherwise the message is kept.
   */
  private failure(p: Provider, msg: string): Error {
    if (isAuthError(msg)) {
      return new CredentialsError(vscode.l10n.t('{0} rejected the credentials ({1}).', this.label(p), msg.slice(0, 120)) + ' ' + setCredentialsHint(), p);
    }
    return new Error(explainLoadError(p, msg, vscode.l10n.t) ?? (msg.startsWith(this.label(p)) ? msg : `${this.label(p)}: ${msg}`));
  }
}
