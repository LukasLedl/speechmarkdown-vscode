/**
 * Dwell selection for the eye tracking panel.
 *
 * Background: with the gaze bridge the panel knows where the user is looking. If the gaze rests on a button long
 * enough (dwell time, e.g. 0.8 s), the button triggers, without a click through Windows Eye Control.
 *
 * Two building blocks, both without browser or VS Code dependencies so they can be tested automatically:
 *  - createMapper: converts gaze points (screen, 0..1) into coordinates inside the panel
 *  - createTracker: decides when a button has been looked at long enough
 *
 * Runs in the panel (as <script>) and in Node (tests, via module.exports).
 */
(function (root) {
  'use strict';



  // ---------- Screen → panel ----------

  /**
   * The panel does not know by itself where it is on the screen. Every mouse event tells it, though:
   * screenX/Y is the position on the screen, clientX/Y the same spot inside the panel.
   * The difference is the position of the panel's top left corner on the screen.
   * So a single click (or mouse move) into the panel is enough to align gaze and panel.
   *
   * height: current height of the panel. The panel sits at the bottom of the VS Code window; when it is made taller,
   * its top edge moves up while the bottom edge stays. This keeps the alignment correct after resizing,
   * without another click.
   */
  function createMapper(height) {
    const m = { known: false, offX: 0, offY: 0, height: height || 0 };

    /** Learn the panel position from a mouse event. */
    m.learn = function (e) {
      m.offX = e.screenX - e.clientX;
      m.offY = e.screenY - e.clientY;
      m.known = true;
    };

    /** Panel height changed: move the top edge accordingly (the bottom edge stays in place). */
    m.resize = function (newHeight) {
      if (m.known) m.offY += m.height - newHeight;
      m.height = newHeight;
    };

    /** Gaze point (0..1 on the screen) → point in the panel; screenW/H in the same units as screenX/Y. */
    m.toClient = function (nx, ny, screenW, screenH) {
      return { x: nx * screenW - m.offX, y: ny * screenH - m.offY };
    };

    return m;
  }



  // ---------- Measuring the dwell time ----------

  /**
   * Decides from the incoming gaze points which button triggers.
   *
   * Regeln:
   *  - The gaze has to rest on the same button for dwellMs in total, then it triggers.
   *  - Short slips (jitter, blinks) up to graceMs do not reset the time.
   *  - After triggering, the same button is locked until the gaze has left it. Otherwise
   *    "e" would be typed again and again while looking at it. For "ee" look away briefly and back.
   *
   *  - Secondary function: if only the right eye was open (left eye closed) for at least winkMs
   *    right before triggering, fire reports the secondary function (alt). If the left eye has only just
   *    been closed, the button waits up to winkMs instead of triggering the normal function too early.
   *
   * update(target, t, wink) with target = button under the gaze (or null), t = time in ms and
   * wink = true while only the right eye is detected.
   * Returns: { target: current candidate, progress: 0..1 for the display, fire: triggered button or null,
   *           alt: secondary function (for the display now, when triggering for fire) }
   */
  function createTracker(opts) {
    const o = Object.assign({ dwellMs: 800, graceMs: 200, maxStepMs: 100, winkMs: 300, blipMs: 60 }, opts || {});
    let cand = null, acc = 0, away = 0, lastT = null, locked = null;
    // New target during the grace time: already counted so the switch costs no time
    let pending = null, pendAcc = 0;
    // Since when has the left eye been closed without interruption? Single dropouts up to blipMs do not break it.
    let winkStart = null, blip = null;

    function update(target, t, wink) {
      // Time since the last point; after gaps at most maxStepMs so a gap does not trigger at once
      const dt = lastT === null ? 0 : Math.max(0, Math.min(t - lastT, o.maxStepMs));
      lastT = t;

      if (wink) {
        if (winkStart === null) winkStart = t;
        blip = null;
      } else if (winkStart !== null) {
        if (blip === null) blip = t;
        if (t - blip > o.blipMs) { winkStart = null; blip = null; }
      }
      const winking = winkStart !== null && blip === null;
      const alt = winking && t - winkStart >= o.winkMs;

      if (target === cand) {
        // Gaze (back) on the candidate: forget the slip, keep counting
        away = 0; pending = null; pendAcc = 0;
        if (cand && cand !== locked) acc += dt;
      } else if (cand === null) {
        // Before, the gaze was on no button: start with the new one right away
        cand = target; acc = 0; away = 0;
        if (locked !== target) locked = null;
      } else {
        // Gaze elsewhere: only after graceMs is this a real switch (jitter and blinks are shorter)
        away += dt;
        if (target === pending) pendAcc += dt; else { pending = target; pendAcc = dt; }
        if (away >= o.graceMs) {
          cand = pending; acc = cand && cand !== locked ? pendAcc : 0;
          away = 0; pending = null; pendAcc = 0;
          if (locked !== cand) locked = null;
        }
      }

      let fire = null;
      if (cand && cand !== locked && acc >= o.dwellMs) {
        // Left eye only just closed: wait at most winkMs until the secondary function is certain
        const waitForWink = winking && !alt && acc < o.dwellMs + o.winkMs;
        if (!waitForWink) { fire = cand; locked = cand; acc = 0; }
      }

      const progress = cand && cand !== locked ? Math.min(1, acc / o.dwellMs) : 0;

      return { target: cand, progress: progress, fire: fire, alt: alt };
    }

    /** Forget everything (e.g. when VS Code is no longer in the foreground). */
    function reset() { cand = null; acc = 0; away = 0; lastT = null; locked = null; pending = null; pendAcc = 0; winkStart = null; blip = null; }

    function setDwell(ms) { o.dwellMs = ms; }

    return { update: update, reset: reset, setDwell: setDwell };
  }

  const api = { createMapper: createMapper, createTracker: createTracker };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Dwell = api;
})(this);
