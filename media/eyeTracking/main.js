(function () {
  const vscode = acquireVsCodeApi();
  const saved = vscode.getState() || {};
  const S = {
    scale: saved.scale || 1,      // zoom factor on the automatically computed key height
    u: 84,
    tab: saved.tab || 'write',
    layer: 'abc', shift: false, rest: false,
    phrasePage: 0, cat: saved.cat || 'pause',
    sel: { a: null, b: null }, tokSig: '',
    st: null, init: null, sources: [], playSeq: 0,
  };
  const save = () => vscode.setState({ scale: S.scale, tab: S.tab, cat: S.cat });
  // Translations (English text → display language), put into the HTML by the extension; {0}, {1} … are placeholders
  let I18N = {};
  try { I18N = JSON.parse(document.getElementById('i18n').textContent || '{}'); } catch (e) { /* englisch */ }
  const T = (msg, ...args) => (I18N[msg] || msg).replace(/\{(\d+)\}/g, (m, i) => (i < args.length ? String(args[i]) : m));
  const fmt = (n) => n.toLocaleString((S.init && S.init.lang) || undefined);
  const send = (m) => vscode.postMessage(m);

  function h(tag, cls, text, attrs) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }
  // onAlt: optional secondary function, triggered in dwell mode when only the right eye is open (left eye closed)
  function btn(cls, text, onClick, attrs, onAlt) {
    const b = h('button', cls, text, attrs);
    b.type = 'button';
    b._hasAlt = !!onAlt;
    b._activate = (alt) => {
      b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 220);
      unlockAudio(); // click = user action: unlock audio for later playback
      (alt && onAlt ? onAlt : onClick)();
      // Focus back to the editor so the Windows on-screen keyboard types there again. Not for buttons that open a quick pick,
      // otherwise the focus change closes the list right away.
      if (!b.dataset.keepFocus) send({ type: 'focus' });
    };
    b.addEventListener('click', () => b._activate(false));
    return b;
  }

  // ---------- Skeleton ----------
  const app = document.getElementById('app');
  app.innerHTML = '';
  const top = h('div', 'top');
  const tabs = h('div', 'tabs');
  const content = h('div', 'content');
  const rest = h('div', 'rest');
  const foot = h('div', 'foot');
  app.append(top, tabs, content, foot, rest);

  // Top bar
  const statusEl = h('div', 'status', T('Ready.'));
  foot.append(statusEl);
  const chip = btn('chip', '', () => setTab('voice'));
  const restBtn = btn('act rest-btn', '⏸ ' + T('Rest'), () => { S.rest = true; document.body.classList.add('is-rest'); });
  top.append(
    btn('act speak', '▶ ' + T('Sentence'), () => send({ type: 'speak', scope: 'sentence' })),
    btn('act speak', '▶ ' + T('Paragraph'), () => send({ type: 'speak', scope: 'paragraph' })),
    btn('act speak', '▶ ' + T('All'), () => send({ type: 'speak', scope: 'all' })),
    btn('act stop', '■ ' + T('Stop'), () => { stopAudio(); send({ type: 'stop' }); }),
    btn('act', '↶ ' + T('Undo'), () => send({ type: 'undo' })),
    chip,
    btn('act', '📄 ' + T('New'), () => send({ type: 'newDoc' }), { 'aria-label': T('New document') }),
    btn('act small', 'A−', () => zoom(-0.1), { 'aria-label': T('Smaller') }),
    btn('act small', 'A+', () => zoom(0.1), { 'aria-label': T('Larger') }),
    restBtn,
  );
  rest.append(h('p', null, T('Rest mode: nothing is triggered.')),
    btn('wake', '▶ ' + T('Continue'), () => { S.rest = false; document.body.classList.remove('is-rest'); }));

  // Tabs
  const TABS = [['write', '⌨ ' + T('Write')], ['phrases', '💬 ' + T('Phrases')], ['voice', '🎙 ' + T('Voice & Export')], ['tags', '🏷 ' + T('Tags')]];
  const tabBtns = {};
  for (const [id, label] of TABS) { tabBtns[id] = btn('tab', label, () => setTab(id)); tabs.append(tabBtns[id]); }

  // Pages
  const pages = { write: h('div', 'page'), phrases: h('div', 'page'), voice: h('div', 'page'), tags: h('div', 'page') };
  Object.values(pages).forEach((p) => content.append(p));

  function setTab(id) {
    S.tab = id; save();
    for (const k in pages) { pages[k].hidden = k !== id; tabBtns[k].classList.toggle('on', k === id); }
  }
  function zoom(d) {
    S.scale = Math.max(0.6, Math.min(1.5, Math.round((S.scale + d) * 10) / 10)); save(); fit();
    status(T('Size: {0} %', Math.round(S.scale * 100)), 'ok');
  }
  function setU(u) { S.u = u; document.documentElement.style.setProperty('--u', u + 'px'); }
  /** Height of the tallest page at the current key size. */
  function pageNeed() {
    let m = 0;
    for (const k in pages) {
      const was = pages[k].hidden; pages[k].hidden = false;
      m = Math.max(m, pages[k].offsetHeight); pages[k].hidden = was;
    }
    return m;
  }
  /** Choose the key height so the tallest page fits into the panel without scrolling (the top bar always stays visible). */
  function fit() {
    let u = 90;
    for (let i = 0; i < 8; i++) {
      setU(u);
      const avail = content.clientHeight, need = pageNeed();
      const nu = Math.max(40, Math.min(130, u * (avail / Math.max(need, 1))));
      if (Math.abs(nu - u) < 1) { u = nu; break; }
      u = nu;
    }
    for (let i = 0; i < 40; i++) {
      setU(Math.floor(u));
      if (u <= 40 || pageNeed() <= content.clientHeight) break;
      u -= 2;
    }
    setU(Math.floor(Math.max(40, Math.min(150, u * S.scale))));
    for (let i = 0; i < 20 && S.u > 40 && S.scale <= 1 && pageNeed() > content.clientHeight; i++) setU(S.u - 1);
  }
  window.addEventListener('resize', fit);

  // ---------- Page: Write ----------
  const sugBar = h('div', 'sugbar');
  const storyBar = h('div', 'storybar');
  const kb = h('div', 'kb');
  pages.write.append(sugBar, storyBar, kb);

  const LAYERS = {
    abc: [
      'qwertzuiopü'.split(''), 'asdfghjklöä'.split(''),
      ['⇧', ...'yxcvbnmß,.'.split('')],
    ],
    sym: [
      '1234567890-'.split(''), '"\':;/&%@#()'.split(''), '€+=*_~[]<>…'.split(''),
    ],
  };
  const keyEls = [];

  /** 'Spaced' layout (setting eyeTracking.layout = spaced): larger gaps, fewer keys, for dwell selection. */
  const spaced = () => S.layoutMode === 'spaced';

  /** Switch layout: rebuild the keyboard, move story bar and status line, recompute the key size. */
  function applyLayout(mode) {
    S.layoutMode = mode === 'spaced' ? 'spaced' : 'standard';
    document.body.classList.toggle('layout-spaced', spaced());
    storyBar.hidden = spaced();
    foot.hidden = spaced();
    if (spaced()) top.insertBefore(statusEl, restBtn); else foot.append(statusEl);
    if (spaced()) S.shift = false;
    renderKeyboard(); paintKeys(); fit();
  }

  function renderKeyboard() {
    kb.innerHTML = ''; keyEls.length = 0;
    LAYERS[S.layer].forEach((row) => {
      const r = h('div', 'row');
      row.forEach((k) => {
        if (k === '⇧') {
          // Spaced: upper case via the left eye; the space stays empty so the letters keep their positions
          if (spaced()) { r.append(h('div', 'keygap')); return; }
          const b = btn('key mod shift', '⇧', () => { S.shift = !S.shift; paintKeys(); });
          b.dataset.shift = '1'; r.append(b); return;
        }
        // Secondary function of letters: upper case without going through the shift key
        const upper = /^\p{L}$/u.test(k) && k !== 'ß' ? () => send({ type: 'key', text: k, shift: true }) : undefined;
        const b = btn('key', k, () => { send({ type: 'key', text: k, shift: S.shift }); if (S.shift) { S.shift = false; paintKeys(); } }, undefined, upper);
        b.dataset.k = k; keyEls.push(b); r.append(b);
      });
      kb.append(r);
    });
    const r4 = h('div', 'row');
    r4.append(
      btn('key mod', S.layer === 'abc' ? '123' : 'abc', () => { S.layer = S.layer === 'abc' ? 'sym' : 'abc'; renderKeyboard(); paintKeys(); }),
      btn('key mod', '⌫', () => send({ type: 'backspace' }), undefined, () => send({ type: 'deleteWord' })),
      spaced() ? null : btn('key mod', '⌫ ' + T('Word'), () => send({ type: 'deleteWord' })),
      btn('key space' + (spaced() ? ' wide' : ''), T('Space'), () => send({ type: 'key', text: ' ' })),
      btn('key', '?', () => send({ type: 'key', text: '?' })),
      btn('key', '!', () => send({ type: 'key', text: '!' })),
      btn('key mod enter', '↵ ' + T('Paragraph'), () => send({ type: 'enter' })),
    );
    // append() writes null as text: remove the empty entries again
    Array.from(r4.childNodes).forEach((n) => { if (n.nodeType === 3) n.remove(); });
    kb.append(r4);
  }
  function paintKeys() {
    const up = S.shift || (S.st && S.st.autoCap);
    for (const b of keyEls) {
      const k = b.dataset.k;
      if (/^\p{L}$/u.test(k) && k !== 'ß') b.textContent = up ? k.toUpperCase() : k.toLowerCase();
    }
    const sh = kb.querySelector('[data-shift]');
    if (sh) sh.classList.toggle('on', S.shift);
  }

  function renderSuggestions() {
    sugBar.innerHTML = '';
    const sug = (S.st && S.st.suggestions) || [];
    for (let i = 0; i < 6; i++) {
      const w = sug[i];
      const b = btn('sug' + (w ? '' : ' empty'), w || '', () => { if (w) send({ type: 'accept', text: w }); });
      sugBar.append(b);
    }
  }

  /** Characters and objects of the story: words that appear capitalized several times in the text. */
  function renderStory() {
    storyBar.innerHTML = '';
    const words = (S.st && S.st.story) || [];
    storyBar.append(h('span', 'storylabel', '★'));
    for (let i = 0; i < 5; i++) {
      const w = words[i];
      storyBar.append(btn('story' + (w ? '' : ' empty'), w || '', () => { if (w) send({ type: 'accept', text: w }); }));
    }
  }

  // ---------- Page: Phrases ----------
  function renderPhrases() {
    const p = pages.phrases; p.innerHTML = '';
    const list = (S.init && S.init.phrases) || [];
    const per = 8, pages_n = Math.max(1, Math.ceil(list.length / per));
    S.phrasePage = Math.min(S.phrasePage, pages_n - 1);
    const grid = h('div', 'grid2');
    list.slice(S.phrasePage * per, S.phrasePage * per + per).forEach((t) =>
      grid.append(btn('phrase', t, () => send({ type: 'phrase', text: t }))));
    const nav = h('div', 'nav');
    nav.append(
      btn('act', '◀ ' + T('Back'), () => { S.phrasePage = (S.phrasePage + pages_n - 1) % pages_n; renderPhrases(); }),
      h('span', 'pg', T('Page {0} of {1}', S.phrasePage + 1, pages_n)),
      btn('act', T('Next') + ' ▶', () => { S.phrasePage = (S.phrasePage + 1) % pages_n; renderPhrases(); }));
    p.append(grid, nav);
  }

  // ---------- Page: Voice & Export ----------
  function renderVoice() {
    const p = pages.voice; p.innerHTML = '';
    if (!S.st) return;
    const grid = h('div', 'grid3');
    S.st.profiles.forEach((pr) => {
      const on = pr.id === S.st.activeId;
      const t = btn('profile' + (on ? ' on' : ''), '', () => send({ type: 'profile', id: pr.id }));
      const kind = pr.notation === 'elevenlabs' ? T('Audio tags (emotion, laughter …)')
        : pr.notation === 'smd' ? T('Voice commands via Speech Markdown') : T('no tags');
      t.append(h('strong', null, pr.label), h('small', null, pr.providerLabel + ' · ' + kind));
      if (on) t.append(h('em', null, T('active')));
      grid.append(t);
    });
    const act = h('div', 'actions');
    act.append(
      btn('big', '⇄ ' + T('Compare A/B (sentence)'), () => send({ type: 'compare' })),
      btn('big primary', '💾 ' + T('Export document as MP3'), () => send({ type: 'export' })),
      btn('big', '＋ ' + T('Voice'), () => send({ type: 'addVoice' }), { 'aria-label': T('Add voice'), 'data-keep-focus': '1' }),
      btn('big', '－ ' + T('Voice'), () => send({ type: 'removeVoice' }), { 'aria-label': T('Remove voice'), 'data-keep-focus': '1' }),
      btn('big', '🔑 ' + T('Credentials'), () => send({ type: 'setCredentials' }), { 'aria-label': T('Change credentials'), 'data-keep-focus': '1' }));
    const q = h('div', 'quota');
    for (const v of Object.values(S.st.quota)) {
      if (v.limit == null) { q.append(h('div', 'qrow', T('{0}: no quota', v.label))); continue; }
      const pct = Math.min(100, Math.round((v.used / v.limit) * 100));
      const row = h('div', 'qrow' + (pct >= 90 ? ' hot' : ''));
      const bar = h('div', 'bar'); const fill = h('i'); fill.style.width = pct + '%'; bar.append(fill);
      row.append(h('span', null, T('{0}: {1} of {2} characters this month', v.label, fmt(v.used), fmt(v.limit))), bar);
      q.append(row);
    }
    const ksr = h('p', 'hint', S.st.ksr == null ? T('Keystroke saving (KSR): not enough data yet.') : T('Keystroke saving through prediction (KSR): {0} %', S.st.ksr));
    p.append(grid, act, q, ksr);
  }

  // ---------- Page: Tags ----------
  function selRange() {
    const t = S.st && S.st.tokens; if (!t || !t.length || S.sel.a == null) return null;
    const a = S.sel.a, b = S.sel.b == null ? a : S.sel.b;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    return { lo, hi, start: t[lo].start, end: t[hi].end };
  }
  function renderTags() {
    const p = pages.tags; p.innerHTML = '';
    if (!S.st || !S.init) return;
    const toks = S.st.tokens || [];
    const strip = h('div', 'strip');
    if (!toks.length) strip.append(h('span', 'hint', T('No sentence at the cursor yet. Write first.')));
    const r = selRange();
    toks.forEach((t, i) => {
      const on = r && i >= r.lo && i <= r.hi;
      strip.append(btn('tok' + (on ? ' on' : ''), t.text, () => {
        if (S.sel.a == null || S.sel.b != null) S.sel = { a: i, b: null }; else S.sel.b = i;
        renderTags();
      }));
    });
    const quick = h('div', 'quick');
    quick.append(
      btn('act', T('Whole sentence'), () => { if (toks.length) { S.sel = { a: 0, b: toks.length - 1 }; renderTags(); } }),
      btn('act', T('From here to the end'), () => { if (S.sel.a != null && toks.length) { S.sel.b = toks.length - 1; renderTags(); } }),
      btn('act', T('Clear selection'), () => { S.sel = { a: null, b: null }; renderTags(); }),
      btn('act warn', T('Remove tags in sentence'), () => {
        const rr = selRange();
        if (rr) send({ type: 'clearTags', start: rr.start, end: rr.end });
        else if (toks.length) send({ type: 'clearTags', start: toks[0].start, end: toks[toks.length - 1].end });
      }));
    // A category saved by an older version may no longer exist: fall back to pauses
    if (!S.init.categories.some((c) => c.id === S.cat)) S.cat = 'pause';
    const cats = h('div', 'cats');
    S.init.categories.forEach((c) => cats.append(btn('cat' + (c.id === S.cat ? ' on' : ''), c.label, () => { S.cat = c.id; save(); renderTags(); })));
    const grid = h('div', 'grid4');
    const notation = (S.st.profiles.find((x) => x.id === S.st.activeId) || {}).notation;
    S.init.tags.filter((t) => t.category === S.cat).forEach((t) => {
      // Pauses exist in both notations; they are converted to fit every voice
      const off = t.engine !== notation && !(t.category === 'pause' && notation !== 'none');
      const b = btn('tag' + (off ? ' off' : '') + (t.engine === 'elevenlabs' ? ' el' : ''), '', () => {
        const rr = selRange();
        send({ type: 'tag', tagId: t.id, start: rr ? rr.start : undefined, end: rr ? rr.end : undefined });
      });
      b.append(h('span', 'ic', t.icon), h('span', null, t.label), h('small', null, t.engine === 'smd' ? 'Speech Markdown' : 'ElevenLabs'));
      grid.append(b);
    });
    p.append(strip, quick, cats, grid);
  }

  // ---------- Audio ----------
  // Web Audio instead of <audio>: every part is decoded separately and scheduled back to back without gaps. The AudioContext
  // is unlocked on the first click, later parts need no start of their own (that was partly blocked).
  let actx = null;
  function audioCtx() {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    return actx;
  }
  function unlockAudio() { try { const c = audioCtx(); if (c.state === 'suspended') c.resume(); } catch (e) { /* no audio support */ } }
  function stopAudio() {
    S.playSeq = (S.playSeq || 0) + 1;
    for (const src of S.sources || []) { try { src.stop(); } catch (e) { /* already stopped */ } }
    S.sources = [];
  }
  async function playItems(items, note) {
    stopAudio();
    const seq = S.playSeq, c = audioCtx();
    // resume() can hang without a real click: wait at most 300 ms
    try { await Promise.race([c.resume(), new Promise((r) => setTimeout(r, 300))]); } catch (e) { /* checked below */ }
    if (c.state !== 'running') {
      // Triggered by dwelling (no real click): the browser blocks the sound. The extension then plays it via Windows.
      send({ type: 'audioBlocked' });
      status(T('Panel audio is locked, playing via Windows instead.'), 'warn');
      return;
    }
    const parts = [];
    for (const it of items) {
      const bytes = Uint8Array.from(atob(it.b64), (ch) => ch.charCodeAt(0));
      try { parts.push({ label: it.label, buf: await c.decodeAudioData(bytes.buffer) }); }
      catch (e) { status(T('Audio of "{0}" cannot be read ({1}).', it.label, it.mime || '?'), 'err'); return; }
      if (seq !== S.playSeq) return;
    }
    let t = c.currentTime + 0.05;
    parts.forEach((p, i) => {
      const src = c.createBufferSource();
      src.buffer = p.buf; src.connect(c.destination); src.start(t);
      S.sources.push(src);
      setTimeout(() => { if (seq === S.playSeq) status(T('Playing: {0}', p.label) + note, 'ok'); }, Math.max(0, (t - c.currentTime) * 1000));
      if (i === parts.length - 1) src.onended = () => { if (seq === S.playSeq) status(T('Done') + note, 'ok'); };
      t += p.buf.duration;
    });
  }

  function status(text, kind) {
    statusEl.textContent = text; statusEl.className = 'status ' + (kind || 'ok');
  }

  function renderChip() {
    if (!S.st) return;
    const pr = S.st.profiles.find((x) => x.id === S.st.activeId);
    if (!pr) return;
    const q = S.st.quota[pr.provider];
    const limited = q && q.limit != null;
    chip.textContent = '🎙 ' + pr.label + (limited ? ` · ${Math.round((q.used / q.limit) * 100)} %` : '');
    chip.title = pr.label; // full name, in case it is shown shortened
    chip.classList.toggle('hot', !!limited && q.used / q.limit >= 0.9);
  }

  // ---------- Dwell selection (gaze instead of click) ----------
  // The extension sends gaze points of the gaze bridge (0..1 on the screen). If the gaze rests on a button
  // long enough, it triggers. The logic lives in dwell.js (window.Dwell) so it can be tested.
  const dwell = { enabled: false, ms: 800, showGaze: true, wink: true, hinted: false, cur: null };
  const mapper = window.Dwell.createMapper(window.innerHeight);
  const tracker = window.Dwell.createTracker({ dwellMs: dwell.ms });
  const gazeDot = h('div', 'gazedot');
  gazeDot.hidden = true;
  document.body.append(gazeDot);

  // Every mouse move and every click tells where the panel is on the screen (see dwell.js)
  ['mousemove', 'mousedown'].forEach((t) => document.addEventListener(t, (e) => {
    const first = !mapper.known;
    mapper.learn(e);
    if (first && dwell.enabled) status(T('Eye tracking: gaze aligned with the panel.'), 'ok');
  }, true));
  window.addEventListener('resize', () => mapper.resize(window.innerHeight));

  function applyDwellConfig(c) {
    if (!c) return;
    dwell.enabled = !!c.enabled; dwell.ms = c.ms || 800; dwell.showGaze = c.showGaze !== false; dwell.wink = c.wink !== false;
    tracker.setDwell(dwell.ms);
    if (!dwell.enabled) clearDwell();
  }

  /** Reset the display: remove the progress bar, hide the gaze point. */
  function clearDwell() {
    tracker.reset();
    setProgress(null, 0, false);
    gazeDot.hidden = true;
  }

  /** Show the progress bar on the button that is being looked at; alt = orange (secondary function). */
  function setProgress(b, p, alt) {
    if (dwell.cur && dwell.cur !== b) { dwell.cur.classList.remove('dwelling', 'dwell-alt'); dwell.cur.style.removeProperty('--dwell'); }
    dwell.cur = b;
    if (b) {
      b.classList.toggle('dwelling', p > 0);
      b.classList.toggle('dwell-alt', p > 0 && !!alt && b._hasAlt);
      b.style.setProperty('--dwell', String(p));
    }
  }

  /** One gaze point: find the button under it, advance the dwell time, trigger if due. */
  function onGaze(m) {
    if (!dwell.enabled) return;
    if (!mapper.known) {
      if (!dwell.hinted) { dwell.hinted = true; status(T('Eye tracking: click once anywhere in the panel so the gaze can be aligned.'), 'warn'); }
      return;
    }

    let target = null;
    if (m.v) {
      const p = mapper.toClient(m.x, m.y, window.screen.width, window.screen.height);
      const inside = p.x >= 0 && p.y >= 0 && p.x < window.innerWidth && p.y < window.innerHeight;
      gazeDot.hidden = !dwell.showGaze || !inside;
      if (inside) {
        gazeDot.style.transform = 'translate(' + p.x + 'px,' + p.y + 'px)';
        const el = document.elementFromPoint(p.x, p.y);
        target = el && el.closest('button');
        // In rest mode only "Continue" may trigger, nothing else
        if (target && S.rest && !target.classList.contains('wake')) target = null;
      }
    }

    // m.w: only the right eye open (left eye closed) = secondary function, if enabled
    const r = tracker.update(target, m.t, dwell.wink && !!m.w);
    setProgress(r.target, r.progress, r.alt);
    if (r.fire) {
      setProgress(null, 0, false);
      if (r.fire._activate) r.fire._activate(r.alt); else r.fire.click();
    }
  }

  // ---------- Messages ----------
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (m.type === 'gaze') { onGaze(m); return; }
    if (m.type === 'gazeLost') { clearDwell(); return; }
    if (m.type === 'dwellConfig') { applyDwellConfig(m.dwell); return; }
    if (m.type === 'layout') { applyLayout(m.layout); return; }
    if (m.type === 'init') { S.init = m; applyDwellConfig(m.dwell); renderPhrases(); renderTags(); applyLayout(m.layout); }
    else if (m.type === 'state') {
      S.st = m;
      const sig = (m.tokens || []).map((t) => t.start + ':' + t.end).join('|');
      if (sig !== S.tokSig) { S.tokSig = sig; S.sel = { a: null, b: null }; }
      renderSuggestions(); renderStory(); paintKeys(); renderChip(); renderVoice(); renderTags();
      if (!S.fitted) { S.fitted = true; fit(); }
      if (!m.hasEditor && S.tab === 'write') status(T('No document open. The first key creates one.'), 'warn');
    }
    else if (m.type === 'status') status(m.text, m.kind);
    else if (m.type === 'play') playItems(m.items, m.note ? ' · ' + m.note : '');
    else if (m.type === 'stop') stopAudio();
  });

  renderKeyboard(); renderSuggestions(); renderStory(); setTab(S.tab); renderPhrases(); fit();
  send({ type: 'ready' });
})();
