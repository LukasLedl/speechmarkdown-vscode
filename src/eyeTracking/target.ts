/** Decides whether a document is a text target for the on-screen keyboard (never code or settings). */
export interface DocInfo { scheme: string; languageId: string; fileName: string; }

const TEXT_LANGS = ['plaintext', 'markdown', 'speechmarkdown'];
const TEXT_EXT = /\.(txt|md|smd|speechmarkdown)$/i;

export function isTextTarget(d: DocInfo): boolean {
  if (d.scheme === 'untitled') { return d.languageId === 'plaintext' || TEXT_LANGS.includes(d.languageId); }
  if (d.scheme !== 'file') { return false; }
  return TEXT_EXT.test(d.fileName);
}
