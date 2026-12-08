/**
 * Starts and watches the gaze bridge (bridge/gazeBridge.ps1), which delivers gaze points from the Tobii eye tracker.
 *
 * Background: the panel is a web page and only sees mouse events, not the gaze. Windows Eye Control
 * does not pass its gaze data to other programs. So the bridge reads it itself via the Tobii Stream
 * Engine and writes every gaze point as a text line to its standard output. This class reads the lines and
 * passes the points on. Nothing is stored (Tobii allows interactive use, no storing).
 */
import * as cp from 'child_process';
import * as path from 'path';
import * as vscode from 'vscode';

/** A gaze point: x/y normalized to the screen (0..1), valid = eyes detected, t = time received in ms. */
export interface GazeSample {
  x: number; y: number; valid: boolean; t: number;
  /** Only the right eye detected (left eye closed): triggers the secondary function of a key. */
  rightOnly: boolean;
}

export class GazeBridge implements vscode.Disposable {
  private proc?: cp.ChildProcessWithoutNullStreams;
  private buffer = '';
  private stopping = false;

  /** Should the bridge run? Then it is restarted after it stopped (e.g. after sleep mode). */
  private wanted = false;
  private dllDir = '';
  private restartTimer?: NodeJS.Timeout;

  /** Delay until the next restart: 3 s, doubled after further failures, at most 30 s. */
  private restartDelay = 3000;

  private sampleEmitter = new vscode.EventEmitter<GazeSample>();
  private statusEmitter = new vscode.EventEmitter<{ ok: boolean; text: string }>();

  /** Every new gaze point (up to 90 per second). */
  readonly onSample = this.sampleEmitter.event;

  /** Connected, error or stopped. */
  readonly onStatus = this.statusEmitter.event;

  constructor(private script: string) {}

  get running(): boolean { return !!this.proc; }

  /** Start the bridge (Windows only). dllDir: folder of tobii_stream_engine.dll, empty = search automatically. */
  start(dllDir = ''): void {
    this.wanted = true;
    this.dllDir = dllDir;
    if (this.restartTimer) { clearTimeout(this.restartTimer); this.restartTimer = undefined; }
    if (this.proc) { return; }
    if (process.platform !== 'win32') {
      this.wanted = false;
      this.statusEmitter.fire({ ok: false, text: vscode.l10n.t('Eye tracking: the gaze bridge only runs on Windows.') });
      return;
    }

    // The Tobii DLL is 32 bit: hence the 32-bit PowerShell from SysWOW64
    const exe = path.join(process.env.WINDIR ?? 'C:\\Windows', 'SysWOW64', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.script];
    if (dllDir) { args.push('-DllDir', dllDir); }

    this.stopping = false;
    this.buffer = '';
    const proc = cp.spawn(exe, args, { windowsHide: true });
    this.proc = proc;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => this.onData(chunk));
    proc.on('error', e => this.statusEmitter.fire({ ok: false, text: vscode.l10n.t('Eye tracking: gaze bridge could not start ({0}).', e.message) }));
    proc.on('exit', () => {
      if (this.proc === proc) { this.proc = undefined; }
      if (this.stopping || !this.wanted) { return; }

      // Stopped unexpectedly (connection lost, Tobii service restarted …): restart automatically later
      const secs = Math.round(this.restartDelay / 1000);
      this.statusEmitter.fire({ ok: false, text: vscode.l10n.t('Eye tracking: gaze bridge stopped, restarting in {0} s.', secs) });
      this.restartTimer = setTimeout(() => { this.restartTimer = undefined; if (this.wanted) { this.start(this.dllDir); } }, this.restartDelay);
      this.restartDelay = Math.min(this.restartDelay * 2, 30000);
    });
  }

  /** If the bridge is not running although it should, restart it right away (e.g. when VS Code becomes active again after wake-up). */
  ensureRunning(): void {
    if (this.wanted && !this.proc) { this.start(this.dllDir); }
  }

  /** Stop the bridge: close its input (the bridge then exits by itself), and kill the process to be safe. */
  stop(): void {
    this.wanted = false;
    if (this.restartTimer) { clearTimeout(this.restartTimer); this.restartTimer = undefined; }
    const proc = this.proc;
    if (!proc) { return; }
    this.stopping = true;
    this.proc = undefined;
    proc.stdin.end();
    proc.kill();
  }

  /** Evaluate the bridge's lines: R = connected, G = gaze point, E = error (see bridge/gazeBridge.ps1). */
  private onData(chunk: string): void {
    this.buffer += chunk;
    let nl: number;

    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);

      if (line.startsWith('G ')) {
        const [, x, y, v, l, r] = line.split(' ');
        this.sampleEmitter.fire({ x: Number(x), y: Number(y), valid: v === '1', t: Date.now(), rightOnly: l === '0' && r === '1' });
      } else if (line.startsWith('R ')) {
        // Connected again: the next restart after a failure uses the short delay again
        this.restartDelay = 3000;
        this.statusEmitter.fire({ ok: true, text: vscode.l10n.t('Eye tracking: gaze connected ({0}).', line.slice(2)) });
      } else if (line.startsWith('E ')) {
        this.statusEmitter.fire({ ok: false, text: vscode.l10n.t('Eye tracking: {0}', line.slice(2)) });
      }
    }
  }

  dispose(): void {
    this.stop();
    this.sampleEmitter.dispose();
    this.statusEmitter.dispose();
  }
}
