import * as vscode from 'vscode';
import * as fs from 'fs';
import { TtsService, Profile, VoiceInfo, CredentialsError } from './tts';
import { PROVIDERS, providerInfo, missingFields, migrateKeys, Credentials } from './providers';

/**
 * Voice profiles (provider + voice) and the active voice. Single source for all parts of the extension:
 * status bar, "Speak Text", diagnostics and the eye tracking panel.
 */
export class Voices {
  readonly tts: TtsService;
  private activeId: string;
  /** Previously active voice (for the A/B comparison). */
  prevId?: string;
  private changed = new vscode.EventEmitter<void>();
  /** Active voice or profile list changed. */
  readonly onDidChange = this.changed.event;

  constructor(private ctx: vscode.ExtensionContext) {
    this.tts = new TtsService(ctx);
    this.activeId = ctx.globalState.get<string>('activeProfile', this.cfg().get<string>('defaultVoiceProfile', ''));
    ctx.subscriptions.push(this.changed, vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('speechmarkdown.voiceProfiles') || e.affectsConfiguration('speechmarkdown.elevenlabs.model')) {
        this.changed.fire();
      }
    }));
  }

  private cfg() { return vscode.workspace.getConfiguration('speechmarkdown'); }

  profiles(): Profile[] { return this.cfg().get<Profile[]>('voiceProfiles', []); }

  /** Profile with this ID, otherwise the active one, otherwise the first. */
  profile(id?: string): Profile {
    const ps = this.profiles();
    return ps.find(p => p.id === id) ?? ps.find(p => p.id === this.activeId) ?? ps[0];
  }

  label(p: string): string { return this.tts.label(p); }

  async setActive(id: string): Promise<boolean> {
    if (id === this.profile().id) { return false; }
    this.prevId = this.profile().id;
    this.activeId = id;
    await this.ctx.globalState.update('activeProfile', id);
    this.changed.fire();
    return true;
  }

  // ---------- Credentials ----------
  async importKeys(): Promise<void> {
    const pick = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { JSON: ['json'] }, title: vscode.l10n.t('Select keys.json') });
    if (!pick) { return; }
    // Structure: { "<provider>": { "<field>": "<value>" } }, field names as in js-tts-wrapper (see data/eyeTracking/keys.example.json)
    const j = migrateKeys(JSON.parse(fs.readFileSync(pick[0].fsPath, 'utf8')));
    const patch: Record<string, Credentials> = {};
    for (const [p, creds] of Object.entries(j)) {
      if (!PROVIDERS.some(x => x.id === p) || !creds || typeof creds !== 'object') { continue; }
      const clean = Object.fromEntries(Object.entries(creds).filter(([, v]) => typeof v === 'string' && v && !/^(HIER|YOUR)_/.test(v)));
      if (Object.keys(clean).length) { patch[p] = clean as Credentials; }
    }
    await this.tts.saveKeys(patch);
    const names = Object.keys(patch).map(p => this.label(p)).join(', ') || vscode.l10n.t('none');
    vscode.window.showInformationMessage(vscode.l10n.t('Credentials saved: {0}. Please delete the file afterwards.', names));
    this.changed.fire();
  }

  async pickProvider(placeHolder: string): Promise<string | undefined> {
    const keys = await this.tts.getKeys();
    const active = this.profile()?.provider;
    const items = PROVIDERS.map(p => {
      const needsKeys = p.fields.length > 0;
      const ready = missingFields(p.id, keys[p.id]).length === 0;
      return {
        label: p.label, id: p.id,
        description: [p.id === active ? vscode.l10n.t('active') : '', needsKeys ? (ready ? vscode.l10n.t('✓ credentials set') : vscode.l10n.t('credentials needed')) : vscode.l10n.t('no credentials needed'), p.local ? vscode.l10n.t('local') : '']
          .filter(Boolean).join(' · '),
        detail: [p.note ? vscode.l10n.t(p.note) : '', p.needs ? vscode.l10n.t('needs extra package {0} (not bundled)', p.needs.join(', ')) : ''].filter(Boolean).join(' · ') || undefined,
      };
    });
    // Provider of the active voice first: it is usually the one meant (e.g. when changing credentials)
    items.sort((a, b) => Number(b.id === active) - Number(a.id === active));
    return (await vscode.window.showQuickPick(items, { placeHolder, matchOnDescription: true, ignoreFocusOut: true }))?.id;
  }

  /** Ask for a provider's credentials and store them in SecretStorage. Without a provider, asks for one. */
  async setCredentials(provider?: string): Promise<boolean> {
    const p = provider ?? await this.pickProvider(vscode.l10n.t('Which provider do you want to save credentials for?'));
    if (!p) { return false; }
    const info = providerInfo(p);
    if (!info.fields.length) { vscode.window.showInformationMessage(vscode.l10n.t('{0} needs no credentials.', info.label)); return true; }
    const cur = (await this.tts.getKeys())[p] ?? {};
    const creds: Credentials = {};
    for (const f of info.fields) {
      const v = await vscode.window.showInputBox({
        title: `${info.label}: ${vscode.l10n.t(f.label)}`, password: !!f.secret, ignoreFocusOut: true,
        prompt: [f.optional || info.anyField ? vscode.l10n.t('Optional.') : '', cur[f.key] ? vscode.l10n.t('Leave empty to keep the saved value.') : ''].filter(Boolean).join(' '),
        value: f.secret ? '' : cur[f.key] ?? '',
      });
      if (v === undefined) { return false; }
      if (v.trim()) { creds[f.key] = v.trim(); }
    }
    await this.tts.saveKeys({ [p]: creds });
    vscode.window.showInformationMessage(vscode.l10n.t('Credentials for {0} saved.', info.label));
    this.changed.fire();
    return true;
  }

  /**
   * Shows an error. If credentials are missing or were rejected, it comes with a "Change credentials" button
   * that opens the input right away. Returns true if new credentials were saved (then another attempt is worthwhile).
   */
  async showError(e: unknown): Promise<boolean> {
    const msg = String((e as any)?.message ?? e);
    if (!(e instanceof CredentialsError)) { vscode.window.showErrorMessage(msg); return false; }
    const change = vscode.l10n.t('Change credentials');
    if (await vscode.window.showErrorMessage(msg, change) !== change) { return false; }
    return this.setCredentials(e.provider);
  }

  // ---------- Choose, add, remove voices ----------
  /**
   * Choose a voice of a provider and make it active. If there is no profile for it yet, one is created
   * (askLabel: ask for a name, otherwise "Voice (Provider)"). Without a provider, the provider is chosen first.
   */
  async chooseVoice(provider?: string, askLabel = false): Promise<Profile | undefined> {
    const p = provider ?? await this.pickProvider(vscode.l10n.t('Choose a provider'));
    if (!p) { return undefined; }
    if (!(await this.tts.hasKeys(p)) && !(await this.setCredentials(p))) { return undefined; }
    // Check the credentials right away, not only when speaking for the first time. If the check fails, the service may
    // just be unreachable: hence "Continue anyway" as a second option.
    const change = vscode.l10n.t('Change credentials'), goOn = vscode.l10n.t('Continue anyway');
    while (!(await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Checking the credentials for {0} …', this.label(p)) },
      () => this.tts.checkKeys(p)))) {
      const a = await vscode.window.showWarningMessage(
        vscode.l10n.t('{0} did not confirm the credentials. The key may be wrong, or the service is unreachable right now.', this.label(p)),
        { modal: true }, change, goOn);
      if (a === goOn) { break; }
      if (a !== change || !(await this.setCredentials(p))) { return undefined; }
    }
    let voices: VoiceInfo[];
    // Wrong credentials: after changing them (button in the error message), load the voices again right away
    for (;;) {
      try {
        voices = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Loading voices of {0} …', this.label(p)) },
          () => this.tts.voices(p));
        break;
      } catch (e) {
        if (!(await this.showError(e))) { return undefined; }
      }
    }
    if (!voices.length) { vscode.window.showWarningMessage(vscode.l10n.t('{0} reports no voices.', this.label(p))); return undefined; }
    const profiles = this.profiles();
    const existing = (v: VoiceInfo) => profiles.find(x => x.provider === p && x.voice === v.id);
    const uiLang = vscode.env.language.slice(0, 2).toLowerCase();
    const own = (l: string) => l.toLowerCase().startsWith(uiLang) ? 0 : 1;
    voices.sort((a, b) => own(a.lang) - own(b.lang) || a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name));
    const pick = await vscode.window.showQuickPick(
      voices.map(v => ({
        label: v.name, v,
        description: [existing(v) ? vscode.l10n.t('voice "{0}"', existing(v)!.label) : '', v.lang, v.gender].filter(Boolean).join(' · '),
        detail: v.id,
      })),
      { placeHolder: vscode.l10n.t('Choose a voice of {0}', this.label(p)), matchOnDescription: true, matchOnDetail: true, ignoreFocusOut: true });
    if (!pick) { return undefined; }
    let profile = existing(pick.v);
    if (!profile) {
      let label: string | undefined = `${pick.v.name} (${this.label(p)})`;
      if (askLabel) {
        label = await vscode.window.showInputBox({ title: vscode.l10n.t('Name of the voice in the panel'), placeHolder: vscode.l10n.t('e.g. Katja (VoiceGarden)'), ignoreFocusOut: true, value: label });
        if (!label) { return undefined; }
      }
      const base = `${p}-${pick.v.id}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      let id = base;
      for (let i = 2; profiles.some(x => x.id === id); i++) { id = `${base}-${i}`; }
      profile = { id, label, provider: p, voice: pick.v.id, ...(pick.v.lang ? { lang: pick.v.lang } : {}) };
      await this.cfg().update('voiceProfiles', [...profiles, profile], this.profilesTarget());
      vscode.window.showInformationMessage(vscode.l10n.t('Voice "{0}" added.', label));
    }
    await this.setActive(profile.id);
    this.changed.fire();
    return profile;
  }

  /** Remove a profile after confirmation. The provider's credentials stay stored. */
  async removeVoice(): Promise<void> {
    const profiles = this.profiles();
    if (profiles.length <= 1) { vscode.window.showWarningMessage(vscode.l10n.t('The last voice cannot be removed.')); return; }
    const activeId = this.profile().id;
    const pick = await vscode.window.showQuickPick(
      profiles.map(p => ({ label: p.label, description: this.label(p.provider) + (p.id === activeId ? ' · ' + vscode.l10n.t('active') : ''), detail: p.voice, p })),
      { placeHolder: vscode.l10n.t('Which voice do you want to remove?'), ignoreFocusOut: true });
    if (!pick) { return; }
    const speakers = Object.entries(vscode.workspace.getConfiguration('speechmarkdown.eyeTracking').get<Record<string, string>>('speakers', {}))
      .filter(([, id]) => id === pick.p.id).map(([name]) => name);
    const hint = speakers.length ? ' ' + vscode.l10n.t('The speakers {0} will then use the active voice.', speakers.join(', ')) : '';
    const remove = vscode.l10n.t('Remove');
    const ok = await vscode.window.showWarningMessage(vscode.l10n.t('Remove voice "{0}"?', pick.p.label) + hint, { modal: true }, remove);
    if (ok !== remove) { return; }
    await this.cfg().update('voiceProfiles', profiles.filter(p => p.id !== pick.p.id), this.profilesTarget());
    if (this.prevId === pick.p.id) { this.prevId = undefined; }
    if (this.activeId === pick.p.id) {
      this.activeId = this.profile().id; // first remaining voice
      await this.ctx.globalState.update('activeProfile', this.activeId);
    }
    vscode.window.showInformationMessage(vscode.l10n.t('Voice "{0}" removed.', pick.p.label));
    this.changed.fire();
  }

  /** Change profiles where they are defined: in the workspace if set there, otherwise in the user settings. */
  private profilesTarget(): vscode.ConfigurationTarget {
    return this.cfg().inspect('voiceProfiles')?.workspaceValue !== undefined
      ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
  }
}
