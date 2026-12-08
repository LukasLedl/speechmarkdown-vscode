import * as vscode from "vscode";
import { JSHoverProvider } from "./hoverProvider";
import { registerLanguageFeatures } from "./languageFeatures";
import { SMLTextWriter } from "./smdOutputProvider";
import { registerEyeTracking } from "./eyeTracking/panel";
import { migrateProsodyEyeSettings } from "./eyeTracking/migrate";
import { Voices } from "./tts/voices";
import { CredentialsError } from "./tts/tts";

// Enable SpeechMarkdown globally, although should be enabled by default already.
import { SpeechMarkdown } from "js-tts-wrapper";
SpeechMarkdown.configureSpeechMarkdown({ enabled: true });

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { play } from "sound-play";

/**
 * Resolves a path that may contain ~ (Unix home) or %USERPROFILE% (Windows) variables
 * @param inputPath The path to resolve
 * @returns The resolved absolute path
 */
function resolvePath(inputPath: string): string {
  if (!inputPath) return inputPath;
  
  let resolvedPath = inputPath.trim();
  
  // Handle ~ for Unix-style home directory
  if (resolvedPath.startsWith('~/') || resolvedPath === '~') {
    resolvedPath = path.join(os.homedir(), resolvedPath.slice(2));
  }
  
  // Handle Windows environment variables like %USERPROFILE%
  if (process.platform === 'win32') {
    resolvedPath = resolvedPath.replace(/%([^%]+)%/g, (match, envVar) => {
      return process.env[envVar] || match;
    });
  }
  
  // Handle Unix-style environment variables like $HOME
  resolvedPath = resolvedPath.replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (match, envVar) => {
    return process.env[envVar] || match;
  });
  
  return path.resolve(resolvedPath);
}


const tts_out_dir = "tts-output";
export function activate(context: vscode.ExtensionContext) {
  const jsCentralProvider = new JSHoverProvider();
  // Voice profiles (provider + voice) and the active voice, shared by status bar, Speak Text and eye tracking panel
  const voices = new Voices(context);

  context.subscriptions.push(
    vscode.commands.registerCommand("speechmarkdown.speakText", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const text = editor.document.getText(editor.selection) || editor.document.getText();
      if (!text) {
        vscode.window.showErrorMessage("Document is empty.");
        return;
      }
      await speakWithTTS(text);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("extension.speechmarkdown2SSML", () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      try {
        const parsedPath = path.parse(editor.document.uri.fsPath);
        const ssmlFileName = path.join(parsedPath.dir, parsedPath.base + ".ssml");
        SMLTextWriter.writeSSMLToFile(editor.document.getText(), ssmlFileName, "microsoft-azure");
      } catch (ex) {
        console.error(ex);
        vscode.window.showErrorMessage("Failed to write SSML file: " + (String(ex)));
      }
    })
  );

  ["typescript", "javascript", "json", "yaml"].forEach(lang => {
    context.subscriptions.push(vscode.languages.registerHoverProvider(lang, jsCentralProvider));
    context.subscriptions.push(vscode.languages.registerCompletionItemProvider(lang, jsCentralProvider));
  });
  // Speech Markdown documents (.smd): suggestions open directly after "[" and ";"
  context.subscriptions.push(vscode.languages.registerHoverProvider("speechmarkdown", jsCentralProvider));
  context.subscriptions.push(vscode.languages.registerCompletionItemProvider("speechmarkdown", jsCentralProvider, "[", ";"));
  const languageApi = registerLanguageFeatures(context);
  // Writing and speaking with eye tracking: on-screen keyboard panel, word prediction, voice profiles
  registerEyeTracking(context, voices, info => languageApi.setActiveProvider(info));
  void migrateProsodyEyeSettings(context);

  const ssmlBtn = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 101);
  ssmlBtn.text = '$(file-sound) SSML Conversion';
  ssmlBtn.command = "extension.speechmarkdown2SSML";
  ssmlBtn.tooltip = "Convert active text file to SSML (Ctrl+Alt+C or F7)";
  ssmlBtn.show();
  context.subscriptions.push(ssmlBtn);

  const speakBtn = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  speakBtn.text = '$(unmute) Speak Text';
  speakBtn.command = "speechmarkdown.speakText";
  speakBtn.tooltip = "Speak selected text or entire document (Ctrl+Alt+S or F8)";
  speakBtn.show();
  context.subscriptions.push(speakBtn);

  const providerBtn = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
  providerBtn.command = "speechmarkdown.selectTTSProvider";
  providerBtn.tooltip = "Select TTS Provider (Ctrl+Alt+P  or F9)";
  providerBtn.show();
  context.subscriptions.push(providerBtn);

  const listVoicesBtn = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 98);
  listVoicesBtn.command = "speechmarkdown.listVoices";
  listVoicesBtn.tooltip = "List and select available voices (Ctrl+Alt+L or F10)";
  listVoicesBtn.show();
  context.subscriptions.push(listVoicesBtn);

  function updateButtons() {
    const profile = voices.profile();
    providerBtn.text = `$(gear) ${profile ? voices.label(profile.provider) : "no provider"}`;
    listVoicesBtn.text = `$(person) ${profile?.label ?? "voice not set"}`;
  }
  updateButtons();
  context.subscriptions.push(voices.onDidChange(updateButtons));

  // Choosing a provider continues with its voice list: a voice profile is always provider + voice
  context.subscriptions.push(
    vscode.commands.registerCommand("speechmarkdown.selectTTSProvider", () => voices.chooseVoice()),
    vscode.commands.registerCommand("speechmarkdown.listVoices", () => voices.chooseVoice(voices.profile()?.provider)),
    vscode.commands.registerCommand("speechmarkdown.addVoice", () => voices.chooseVoice(undefined, true)),
    vscode.commands.registerCommand("speechmarkdown.removeVoice", () => voices.removeVoice()),
    vscode.commands.registerCommand("speechmarkdown.setCredentials", () => voices.setCredentials()),
    vscode.commands.registerCommand("speechmarkdown.importCredentials", () => voices.importKeys())
  );

  function getTimestamp(): string {
    const d = new Date();
    const pad = (n: number) => n.toString().padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  }

  async function speakWithTTS(text: string) {
    const config = vscode.workspace.getConfiguration("speechmarkdown");
    const profile = voices.profile();
    if (!profile) {
      vscode.window.showErrorMessage("No voice selected. Use \"Select TTS Provider\" first.");
      return;
    }

    try {
      const editor = vscode.window.activeTextEditor;

      //basename and directory of the current file or defaults
      const baseName = editor && editor.document.uri.fsPath
        ? path.basename(editor.document.uri.fsPath, path.extname(editor.document.uri.fsPath))
        : "untitled";
      const baseDirectory = editor && editor.document.uri.fsPath
        ? path.dirname(editor.document.uri.fsPath).trim()
        : os.homedir();
      // Determine the extension of the currently opened file (includes leading dot, e.g. ".ts")
      const fileExtension = editor && editor.document.uri.fsPath
        ? path.extname(editor.document.uri.fsPath).toLowerCase()
        : "";

      const configOutDir = config.get<string>("outputDir")?.trim();
      const resolvedConfigOutDir = configOutDir ? resolvePath(configOutDir) : null;

      const fileName = `${profile.provider.replace(/s+/g, "")}_${baseName}_${getTimestamp()}.mp3`;
      const outDir = path.resolve(resolvedConfigOutDir || baseDirectory, tts_out_dir);

      // .ssml files go to the provider unchanged, everything else is converted from Speech Markdown
      const result = await voices.tts.synth(profile, text, fileExtension === ".ssml");
      fs.mkdirSync(outDir, { recursive: true });
      const fullPath = path.join(outDir, fileName);
      fs.writeFileSync(fullPath, result.bytes);
      vscode.window.showInformationMessage(`Saved audio: ${fullPath}`);
      await play(fullPath);
    } catch (err: any) {
      if (err instanceof CredentialsError) { void voices.showError(err); }
      else { vscode.window.showErrorMessage(`TTS/Playback Error: ${err.message}`); }
      console.error(err);
    }
  }

  // Lets other extensions (e.g. Prosody Eye) announce the active TTS provider for diagnostics
  return languageApi;
}
