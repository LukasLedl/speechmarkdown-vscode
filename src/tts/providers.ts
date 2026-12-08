/** All speech providers of js-tts-wrapper with their credentials (without vscode, so it can be tested). */

export interface Field { key: string; label: string; secret?: boolean; optional?: boolean; }

export interface ProviderInfo {
  /** Engine name in js-tts-wrapper (createTTSClient). */
  id: string;
  label: string;
  fields: Field[];
  /** One of the fields is enough (instead of all required fields). */
  anyField?: boolean;
  /** Understands SSML: Speech Markdown is converted by the wrapper. Otherwise tags are removed. */
  ssml?: boolean;
  /** Runs on the local PC: no quota. */
  local?: boolean;
  /** npm packages the wrapper loads for this provider and that are not bundled. */
  needs?: string[];
  note?: string;
}

const apiKey: Field = { key: 'apiKey', label: 'API key', secret: true };
const keyOnly = (id: string, label: string): ProviderInfo => ({ id, label, fields: [apiKey] });

/** Order = order in the picker. The providers used in the project come first. */
export const PROVIDERS: ProviderInfo[] = [
  { id: 'elevenlabs', label: 'ElevenLabs', fields: [apiKey], note: 'audio tags like [laughs] (model eleven_v3)' },
  { id: 'sapi', label: 'Windows SAPI', fields: [], ssml: true, local: true,
    note: 'all SAPI 5 voices installed on Windows, e.g. via VoiceGarden' },
  { id: 'witai', label: 'Wit.ai', fields: [{ key: 'token', label: 'Server Access Token', secret: true }], ssml: true },
  { id: 'azure', label: 'Azure', ssml: true,
    fields: [{ key: 'subscriptionKey', label: 'Key', secret: true }, { key: 'region', label: 'Region (e.g. westeurope)' }] },
  { id: 'polly', label: 'Amazon Polly', ssml: true, needs: ['@aws-sdk/client-polly'],
    fields: [{ key: 'accessKeyId', label: 'Access Key ID' }, { key: 'secretAccessKey', label: 'Secret Access Key', secret: true },
      { key: 'region', label: 'Region (e.g. eu-central-1)' }] },
  { id: 'google', label: 'Google Cloud', ssml: true, anyField: true, needs: ['@google-cloud/text-to-speech'],
    fields: [{ key: 'keyFilename', label: 'Path to the JSON key file', optional: true }, { ...apiKey, optional: true }] },
  { id: 'watson', label: 'IBM Watson', ssml: true,
    fields: [apiKey, { key: 'region', label: 'Region (e.g. eu-de)' }, { key: 'instanceId', label: 'Instance ID' }] },
  { id: 'cerevoice', label: 'CereVoice', ssml: true,
    fields: [{ key: 'email', label: 'Email' }, { key: 'password', label: 'Password', secret: true }] },
  { ...keyOnly('openai', 'OpenAI'), needs: ['openai'] },
  { id: 'playht', label: 'PlayHT', fields: [apiKey, { key: 'userId', label: 'User ID' }] },
  keyOnly('cartesia', 'Cartesia'),
  keyOnly('deepgram', 'Deepgram'),
  keyOnly('fishaudio', 'Fish Audio'),
  keyOnly('gemini', 'Google Gemini'),
  keyOnly('hume', 'Hume'),
  keyOnly('mistral', 'Mistral'),
  keyOnly('modelslab', 'ModelsLab'),
  keyOnly('murf', 'Murf'),
  keyOnly('resemble', 'Resemble'),
  keyOnly('unrealspeech', 'Unreal Speech'),
  keyOnly('upliftai', 'Uplift AI'),
  keyOnly('xai', 'xAI Grok'),
  { id: 'espeak', label: 'eSpeak NG', fields: [], local: true, needs: ['text2wav'] },
  { id: 'espeak-wasm', label: 'eSpeak NG (WASM)', fields: [], local: true, needs: ['mespeak'] },
  { id: 'sherpaonnx', label: 'Sherpa-ONNX', local: true, needs: ['sherpa-onnx-node'],
    fields: [{ key: 'modelPath', label: 'Path to the model', optional: true }, { key: 'tokensPath', label: 'Path to tokens.txt', optional: true }] },
  { id: 'sherpaonnx-wasm', label: 'Sherpa-ONNX (WASM)', fields: [], local: true, needs: ['js-untar'] },
];

export function providerInfo(id: string): ProviderInfo {
  return PROVIDERS.find(p => p.id === id) ?? { id, label: id, fields: [] };
}

export type Credentials = Record<string, string>;

/** Required fields that are still missing in the credentials. */
export function missingFields(id: string, creds: Credentials | undefined): Field[] {
  const info = providerInfo(id);
  const has = (f: Field) => !!creds?.[f.key]?.trim();
  if (info.anyField) { return info.fields.some(has) ? [] : info.fields; }
  return info.fields.filter(f => !f.optional && !has(f));
}

/** Convert the old key storage ({ azure: { key, region }, elevenlabs: { key } }) to the wrapper's field names. */
export function migrateKeys(raw: Record<string, Credentials>): Record<string, Credentials> {
  const out: Record<string, Credentials> = { ...raw };
  if (out.azure?.key && !out.azure.subscriptionKey) {
    const { key, ...rest } = out.azure;
    out.azure = { ...rest, subscriptionKey: key };
  }
  if (out.elevenlabs?.key && !out.elevenlabs.apiKey) {
    const { key, ...rest } = out.elevenlabs;
    out.elevenlabs = { ...rest, apiKey: key };
  }
  return out;
}

/**
 * Language of a voice. If the name or ID contains a language (e.g. "de-DE-KatjaNeural"), that one applies:
 * VoiceGarden reports its Edge voices to SAPI as en-US although they are German.
 */
export function voiceLang(id: string, name: string, reported: string): string {
  const m = `${name} ${id}`.match(/(?:^|[^a-zA-Z])([a-z]{2})[-_]([A-Z]{2})(?![a-zA-Z])/);
  return m ? `${m[1]}-${m[2]}` : reported;
}

/** Formats an English text with {0}, {1} … (in the extension: vscode.l10n.t, which also translates it). */
export type Translate = (message: string, ...args: (string | number | boolean)[]) => string;
const plain: Translate = (message, ...args) => message.replace(/\{(\d+)\}/g, (m, i) => (i < args.length ? String(args[i]) : m));

/**
 * Did the provider reject the credentials? Detects HTTP 401/403 and the usual provider messages
 * ("Unauthorized", "invalid API key" …). Then only a new key helps, not another attempt.
 */
export function isAuthError(message: string): boolean {
  return /\b(401|403)\b|unauthori[sz]ed|forbidden|authenticat|permission denied|access denied|(invalid|incorrect|wrong)[^.]{0,30}(api[ _-]?key|key|token|credential|subscription)/i.test(message);
}

/** Names the missing extra package if the wrapper could not load it. */
export function explainLoadError(id: string, message: string, t: Translate = plain): string | undefined {
  const m = message.match(/Cannot find (?:module|package) ['"]([^'"]+)['"]/);
  const pkg = m?.[1] ?? providerInfo(id).needs?.find(n => message.includes(n));
  if (!pkg) { return undefined; }
  return t('{0} needs the npm package "{1}", which is not bundled with this extension.', providerInfo(id).label, pkg);
}
