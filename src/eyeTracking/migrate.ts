import * as vscode from 'vscode';

/** Settings of the former standalone extension "Prosody Eye" (prosodyEye.*) → new name under speechmarkdown.* */
const MOVED: Record<string, string> = {
  profiles: 'voiceProfiles',
  defaultProfile: 'defaultVoiceProfile',
  quotas: 'quotas',
  speakers: 'eyeTracking.speakers',
  autoSpace: 'eyeTracking.autoSpace',
  inlineSuggestions: 'eyeTracking.inlineSuggestions',
};
const DONE = 'eyeTracking.settingsMigrated';

/**
 * Copies settings from prosodyEye.* to speechmarkdown.* once, without overwriting existing values.
 * Credentials are in the old extension's SecretStorage and cannot be copied.
 */
export async function migrateProsodyEyeSettings(ctx: vscode.ExtensionContext): Promise<void> {
  if (ctx.globalState.get<boolean>(DONE)) { return; }
  const oldCfg = vscode.workspace.getConfiguration('prosodyEye');
  const newCfg = vscode.workspace.getConfiguration('speechmarkdown');
  let found = false;
  for (const [oldKey, newKey] of Object.entries(MOVED)) {
    const o = oldCfg.inspect(oldKey);
    const n = newCfg.inspect(newKey);
    if (o?.globalValue !== undefined) {
      found = true;
      if (n?.globalValue === undefined) { await newCfg.update(newKey, o.globalValue, vscode.ConfigurationTarget.Global); }
    }
    if (o?.workspaceValue !== undefined && vscode.workspace.workspaceFolders?.length) {
      found = true;
      if (n?.workspaceValue === undefined) { await newCfg.update(newKey, o.workspaceValue, vscode.ConfigurationTarget.Workspace); }
    }
  }
  if (found) {
    // Prosody Eye used eleven_v3 (audio tags) by default; Speech Markdown otherwise uses eleven_multilingual_v2.
    const smd = vscode.workspace.getConfiguration('speechmarkdown');
    const model = oldCfg.inspect<string>('elevenLabsModel')?.globalValue ?? 'eleven_v3';
    if (smd.inspect('elevenlabs.model')?.globalValue === undefined) {
      await smd.update('elevenlabs.model', model, vscode.ConfigurationTarget.Global);
    }
    void vscode.window.showInformationMessage(vscode.l10n.t(
      'Settings from Prosody Eye were taken over. Please enter the credentials once more: command "Speech Markdown: Set Credentials for Provider".'));
  }
  await ctx.globalState.update(DONE, true);
}
