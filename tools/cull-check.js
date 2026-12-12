/* Soldier-culling correctness check. Development only — not loaded by
 * index.html.
 *
 * Usage: open http://localhost:8099/?autostart=1, paste this file into the
 * console, then run
 *   await cullCheck()            // 150 random camera spots
 *
 * At each spot it renders the frame with soldier culling on and off and
 * compares every pixel. Culling may only skip soldiers that are truly out
 * of view, so the two images must match (shadows included). Reports the
 * spots that differ; a diff of a pixel or two with no soldier to blame is
 * rendering noise. */
window.cullCheck = async function cullCheck(n = 150, seed = 12345) {
  const g = window.__game;
  const sq = g.squad;
  const gl = g.renderer.getContext();
  g.setPaused(true);
  const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
  const a = new Uint8Array(W * H * 4), b = new Uint8Array(W * H * 4);
  const grab = (buf) => { g.renderOnce(); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf); };
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const inside = (x, z) => g.level.colliders.some((c) => x > c.min.x - 0.4 && x < c.max.x + 0.4
    && z > c.min.z - 0.4 && z < c.max.z + 0.4 && c.min.y < 1.8 && c.max.y > 0.2);
  const res = [];
  for (let tries = 0; res.length < n && tries < 5000; tries++) {
    const x = -6 + rnd() * 26, z = rnd() * 88, yaw = rnd() * Math.PI * 2, pitch = (rnd() - 0.5) * 0.3;
    if (inside(x, z)) continue;
    g.place(x, 0, z, yaw, pitch);
    g.player._applyCamera();
    sq.cullEnabled = true;
    g.render(); g.render();                 // two checks: hiding needs two in a row
    grab(a);
    const hidden = sq._culled.length;
    sq.cullEnabled = false;
    grab(b);
    let diff = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (Math.abs(a[i] - b[i]) > 2 || Math.abs(a[i + 1] - b[i + 1]) > 2 || Math.abs(a[i + 2] - b[i + 2]) > 2) diff++;
    }
    res.push({ x: +x.toFixed(2), z: +z.toFixed(2), yaw: +yaw.toFixed(3), pitch: +pitch.toFixed(3), hidden, diff });
  }
  sq.cullEnabled = true;
  const bad = res.filter((r) => r.diff > 0);
  const summary = {
    spots: res.length,
    avgHidden: +(res.reduce((s, r) => s + r.hidden, 0) / res.length).toFixed(2),
    spotsWithDiff: bad.length,
    bad,
  };
  console.log('[cullCheck]', JSON.stringify(summary));
  return summary;
};
