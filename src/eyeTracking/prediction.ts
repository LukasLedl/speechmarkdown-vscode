interface Entry { display: string; freq: number; user: number; }

export interface PredictorState {
  user: Record<string, { d: string; n: number }>;
  bigrams: Record<string, Record<string, number>>;
}

const WORD_RE = /^[\p{L}][\p{L}\p{N}-]*$/u;

const FORMAL = new Set(['sie', 'ihr', 'ihre', 'ihren', 'ihrem', 'ihrer', 'ihres', 'ihnen']);

/**
 * Story words: nouns and names that appear at least twice in the text.
 * In German, nouns are capitalized. At the start of a sentence a capitalized word only counts
 * if it is also capitalized in the middle of a sentence (otherwise it would be "Der", "Und" …).
 * Speaker lines "@Anna:" count as the middle of a sentence so character names are recognized.
 * Returns: most frequent first, on a tie the most recently used.
 */
export function extractStory(text: string, skipEnd?: number, max = 12): string[] {
  const re = /(?<![\p{L}\p{N}-])\p{Lu}[\p{Ll}-]{2,}(?![\p{L}\p{N}])/gu;
  const hits: { w: string; k: string; initial: boolean; at: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (skipEnd !== undefined && m.index + m[0].length === skipEnd) { continue; } // word currently being typed
    const raw = text.slice(0, m.index);
    const trimmed = raw.replace(/[ \t„“"»«'‚‘]+$/u, '');
    const initial = !raw.endsWith('@') && (trimmed === '' || /[.!?:\n]$/.test(trimmed));
    const k = m[0].toLowerCase();
    if (FORMAL.has(k)) { continue; }
    hits.push({ w: m[0], k, initial, at: m.index });
  }
  const nounLike = new Set(hits.filter(h => !h.initial).map(h => h.k));
  const agg = new Map<string, { w: string; n: number; last: number }>();
  for (const h of hits) {
    if (h.initial && !nounLike.has(h.k)) { continue; }
    const e = agg.get(h.k);
    if (e) { e.n++; e.last = h.at; } else { agg.set(h.k, { w: h.w, n: 1, last: h.at }); }
  }
  return [...agg.values()].filter(e => e.n >= 2).sort((a, b) => b.n - a.n || b.last - a.last).slice(0, max).map(e => e.w);
}

/** Text of the current sentence in the line (without "@Anna:" and without earlier sentences). */
export function sentenceStart(lineBefore: string): string {
  return lineBefore.replace(/^@[\p{L}\p{N}_-]+:\s*/u, '').split(/[.!?]+\s+/u).pop() ?? '';
}

/**
 * Rest of a known phrase if the current sentence is its beginning (case-insensitive). Only from the second word on:
 * for the first word ("Hal") a word completion ("Hallo", "Halt") fits better than a whole sentence.
 */
export function completePhrase(phrases: string[], start: string): string | undefined {
  const s = start.trimStart();
  if (!/\s/.test(s)) { return undefined; }
  const low = s.toLowerCase();
  return phrases.find(p => p.length > s.length && p.toLowerCase().startsWith(low))?.slice(s.length);
}

/**
 * Offline word prediction: prefix search over a sorted word list,
 * weighted by frequency, previous word (bigram) and personal use.
 */
export class Predictor {
  private entries = new Map<string, Entry>();
  private sorted: string[] = [];
  private dirty = true;
  private bigrams = new Map<string, Map<string, number>>();
  private storyKeys = new Set<string>();

  /** Words in descending frequency, separated by whitespace. Nouns capitalized. */
  loadWords(text: string): void {
    const words = text.split(/\s+/).filter(w => WORD_RE.test(w));
    words.forEach((w, i) => {
      const key = w.toLowerCase();
      if (!this.entries.has(key)) {
        this.entries.set(key, { display: w, freq: 1_000_000 / (i + 10), user: 0 });
      }
    });
    this.dirty = true;
  }

  /** Phrases, one per line: provide bigrams for next-word suggestions. */
  loadPhrases(text: string): string[] {
    const phrases = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    for (const p of phrases) {
      const ws = p.split(/\s+/).map(w => w.replace(/[.,!?;:]/g, ''));
      for (let i = 0; i < ws.length; i++) {
        this.ensure(ws[i]);
        if (i > 0) { this.addBigram(ws[i - 1].toLowerCase(), ws[i].toLowerCase(), 3); }
      }
    }
    return phrases;
  }

  /** Is the word part of the bundled word list (not only learned from the user)? */
  isBase(word: string): boolean {
    const e = this.entries.get(word.toLowerCase());
    return !!e && e.freq > 100;
  }

  /** Story words of the current document: added to the dictionary and suggested first. */
  registerStory(words: string[]): void {
    this.storyKeys = new Set(words.map(w => w.toLowerCase()));
    for (const w of words) { this.ensure(w).display = w; }
  }

  /** Learns a word used by the user (and the word pair). */
  learn(word: string, prev?: string): void {
    if (!WORD_RE.test(word) || word.length < 2) { return; }
    const e = this.ensure(word);
    e.user += 1;
    if (!e.display.match(/^\p{Lu}/u) && word.match(/^\p{Lu}/u) && word.slice(1) === word.slice(1).toLowerCase()) {
      // Adopt the user's capitalization (nouns, names) unless it is probably the start of a sentence
      if (e.user > 1) { e.display = word; }
    }
    if (prev) { this.addBigram(prev.toLowerCase(), word.toLowerCase(), 5); }
  }

  suggest(prefix: string, prev: string | undefined, n = 6): string[] {
    const p = prefix.toLowerCase();
    const follow = prev ? this.bigrams.get(prev.toLowerCase()) : undefined;
    const scored: [string, number][] = [];
    if (p.length === 0) {
      if (follow) { for (const [k, c] of follow) { scored.push([k, c * 1e5]); } }
      if (scored.length < n) {
        for (const k of this.topUnigrams(40)) { scored.push([k, this.score(k, follow) * 0.1]); }
      }
    } else {
      this.ensureSorted();
      let lo = this.lowerBound(p);
      let seen = 0;
      while (lo < this.sorted.length && this.sorted[lo].startsWith(p) && seen < 400) {
        const k = this.sorted[lo++];
        seen++;
        scored.push([k, this.score(k, follow)]);
      }
    }
    scored.sort((a, b) => b[1] - a[1]);
    const out: string[] = [];
    for (const [k] of scored) {
      const d = this.entries.get(k)?.display ?? k;
      if (!out.includes(d) && d.toLowerCase() !== p) { out.push(d); }
      if (out.length >= n) { break; }
    }
    return out;
  }

  exportState(): PredictorState {
    const user: PredictorState['user'] = {};
    for (const [k, e] of this.entries) { if (e.user > 0) { user[k] = { d: e.display, n: e.user }; } }
    const bigrams: PredictorState['bigrams'] = {};
    for (const [a, m] of this.bigrams) { bigrams[a] = Object.fromEntries(m); }
    return { user, bigrams };
  }

  importState(s: PredictorState | undefined): void {
    if (!s) { return; }
    for (const v of Object.values(s.user ?? {})) {
      const e = this.ensure(v.d);
      e.user = Math.max(e.user, v.n);
      e.display = v.d;
    }
    for (const [a, m] of Object.entries(s.bigrams ?? {})) {
      for (const [b, c] of Object.entries(m)) { this.addBigram(a, b, 0, c); }
    }
  }

  /** Learn the lexicon from any text (text file import). */
  learnText(text: string): number {
    const ws = text.split(/\s+/).map(w => w.replace(/^[^\p{L}]+|[^\p{L}\p{N}-]+$/gu, '')).filter(Boolean);
    let prev: string | undefined;
    for (const w of ws) { this.learn(w, prev); prev = w; }
    return ws.length;
  }

  private score(k: string, follow?: Map<string, number>): number {
    const e = this.entries.get(k)!;
    return e.freq + e.user * 20_000 + (follow?.get(k) ?? 0) * 100_000 + (this.storyKeys.has(k) ? 2_000_000 : 0);
  }

  private ensure(word: string): Entry {
    const key = word.toLowerCase();
    let e = this.entries.get(key);
    if (!e) { e = { display: word, freq: 5, user: 0 }; this.entries.set(key, e); this.dirty = true; }
    return e;
  }

  private addBigram(a: string, b: string, inc: number, set?: number): void {
    let m = this.bigrams.get(a);
    if (!m) { m = new Map(); this.bigrams.set(a, m); }
    m.set(b, set ?? (m.get(b) ?? 0) + inc);
  }

  private ensureSorted(): void {
    if (this.dirty) { this.sorted = [...this.entries.keys()].sort(); this.dirty = false; }
  }

  private lowerBound(p: string): number {
    let lo = 0, hi = this.sorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.sorted[mid] < p) { lo = mid + 1; } else { hi = mid; } }
    return lo;
  }

  private topUnigrams(n: number): string[] {
    return [...this.entries.entries()].sort((a, b) => b[1].freq - a[1].freq).slice(0, n).map(e => e[0]);
  }
}
