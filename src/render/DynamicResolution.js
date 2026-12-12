/* Dynamic resolution: render the 3D scene at a lower internal resolution
 * when the GPU cannot finish a frame in time, and climb back to full
 * resolution when it can. The HUD is HTML and the composite pass draws at
 * the canvas size, so text and UI stay sharp; only the scene is upscaled.
 *
 * Signal. With EXT_disjoint_timer_query_webgl2 (most desktop browsers) the
 * GPU time of each frame is measured directly, so the decision does not
 * depend on vsync and a CPU-bound frame never triggers a pointless blur.
 * Without it, fall back to the gap between frames: step down when frames
 * are late, keep the step only if it actually bought time back (if not,
 * the machine is CPU-bound and blurring it is pure loss), and probe one
 * step up now and then.
 *
 * Budget. The frame interval the player can actually see: the display's
 * refresh interval (estimated from the fastest sustained frame gaps) or
 * the FPS cap, whichever is longer. */

export const RES_STEPS = [1.0, 0.9, 0.8, 0.7, 0.6, 0.5];

const DOWN_AT = 0.85;   // step down when GPU time > 85% of the budget
const UP_AT = 0.65;     // step up when the predicted GPU time < 65%
const WINDOW_S = 0.75;  // seconds of samples behind each decision
const HOLD_S = 1.5;     // settle time after a change
const REFRESH_MS = [240, 165, 144, 120, 100, 90, 75, 60, 50, 30].map((hz) => 1000 / hz);

export class DynamicResolution {
  constructor(renderer, onScale) {
    this.enabled = true;
    this.index = 0;
    this.onScale = onScale;
    this.gl = renderer.getContext();
    this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this._free = [];
    this._pending = [];
    this._active = null;
    this._gpu = [];          // GPU ms samples since the last decision
    this._gaps = [];         // frame-gap ms samples since the last decision
    this._refreshMs = 1000 / 60;
    this._refreshSeen = [];
    this._hold = HOLD_S;
    this._t = 0;
    this._probe = null;      // fallback path: { gapBefore, from } while testing a step
    this._floor = RES_STEPS.length - 1;
    this._upProbeT = 0;
  }

  get scale() { return this.enabled ? RES_STEPS[this.index] : 1; }

  /* Wrap the frame's GPU work: call before and after rendering. */
  beginFrame() {
    if (!this.ext || !this.enabled || this._active) return;
    const gl = this.gl;
    const q = this._free.pop() || gl.createQuery();
    gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this._active = q;
  }

  endFrame() {
    if (!this._active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this._pending.push(this._active);
    this._active = null;
  }

  /* Once per presented frame. gapMs: time since the previous frame;
   * capMs: 1000 / fps cap, or 0 when uncapped. */
  update(dt, gapMs, capMs) {
    if (!this.enabled) return;
    this._collect();
    if (gapMs > 0 && gapMs < 250) {
      this._gaps.push(gapMs);
      this._trackRefresh(gapMs);
    }
    this._t += dt;
    this._hold -= dt;
    if (this._t < WINDOW_S || this._hold > 0) return;
    const budget = Math.max(this._refreshMs, capMs || 0);
    if (this.ext) this._decideGpu(budget);
    else this._decideGaps(budget);
    this._t = 0;
    this._gpu.length = 0;
    this._gaps.length = 0;
  }

  setEnabled(on) {
    if (this.enabled === !!on) return;
    this.enabled = !!on;
    this._gpu.length = 0;
    this._gaps.length = 0;
    this._hold = HOLD_S;
    this.onScale?.(this.scale);
  }

  reset() {
    this._set(0);
    this._floor = RES_STEPS.length - 1;
    this._probe = null;
  }

  _collect() {
    if (!this.ext) return;
    const gl = this.gl;
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
    while (this._pending.length) {
      const q = this._pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      this._pending.shift();
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
      if (!disjoint) this._gpu.push(ns / 1e6);
      this._free.push(q);
    }
  }

  /* Refresh interval. Only gaps from frames the GPU finished with room to
   * spare are counted (a late frame is followed by short catch-up gaps
   * that would read as a faster display), and the median is snapped to a
   * standard refresh rate so a noisy window can't shrink the budget. */
  _trackRefresh(gapMs) {
    if (this.ext) {
      const last = this._gpu[this._gpu.length - 1];
      if (last === undefined || last > this._refreshMs * 0.6) return;
    }
    const s = this._refreshSeen;
    s.push(gapMs);
    if (s.length < 120) return;
    const mid = median(s);
    s.length = 0;
    let best = REFRESH_MS[0];
    for (const r of REFRESH_MS) if (Math.abs(r - mid) < Math.abs(best - mid)) best = r;
    this._refreshMs = best;
  }

  _decideGpu(budget) {
    if (this._gpu.length < 5) return;
    const gpu = median(this._gpu);
    const cur = RES_STEPS[this.index];
    if (gpu > budget * DOWN_AT && this.index < RES_STEPS.length - 1) {
      this._set(this.index + 1);
    } else if (this.index > 0) {
      const up = RES_STEPS[this.index - 1];
      if (gpu * (up * up) / (cur * cur) < budget * UP_AT) this._set(this.index - 1);
    }
  }

  _decideGaps(budget) {
    if (this._gaps.length < 10) return;
    const gap = median(this._gaps);
    if (this._probe) {
      const p = this._probe;
      this._probe = null;
      if (p.down && gap > p.gapBefore * 0.94) {
        this._floor = p.from;          // did not pay for itself: CPU-bound
        this._set(p.from);
      } else if (!p.down && gap > budget * 1.1) {
        this._set(p.from);             // going up made frames late again
      }
      return;
    }
    if (gap > budget * 1.2 && this.index < this._floor) {
      this._probe = { down: true, from: this.index, gapBefore: gap };
      this._set(this.index + 1);
      return;
    }
    this._upProbeT += WINDOW_S;
    if (this.index > 0 && gap < budget * 1.05 && this._upProbeT > 8) {
      this._upProbeT = 0;
      this._probe = { down: false, from: this.index };
      this._set(this.index - 1);
    }
  }

  _set(i) {
    if (i === this.index) return;
    this.index = i;
    this._hold = HOLD_S;
    this.onScale?.(this.scale);
  }
}

function median(a) {
  const s = a.slice().sort((x, y) => x - y);
  return s[s.length >> 1];
}
