/* Cinder Ops render benchmark. Development only — not loaded by index.html.
 *
 * Usage: open http://localhost:8099/?autostart=1 and, once the raid has
 * started, paste this file into the console (or inject it), then run
 *   await bench()
 *
 * It parks the player at a few fixed views and times N full renders per
 * view with gl.finish(), so the number is real CPU+GPU work per frame and
 * is not hidden by vsync. Run it before and after a change and compare. */
window.bench = async function bench({ frames = 60, quality } = {}) {
  const g = window.__game;
  if (!g) throw new Error('game not booted (window.__game missing)');
  if (quality) g.setQuality(quality, { persist: false });
  const gl = g.renderer.getContext();
  const views = [
    { name: 'spawn alley', x: 0.2, z: 4, yaw: Math.PI, pitch: 0 },
    { name: 'main street', x: 0.0, z: 30, yaw: Math.PI, pitch: 0 },
    { name: 'market', x: 14, z: 50, yaw: Math.PI, pitch: 0 },
    { name: 'street back', x: 0.0, z: 60, yaw: 0, pitch: 0 },
  ];
  const wasPaused = g.paused;
  g.setPaused(true);                         // stop the live loop while timing
  const out = [];
  for (const v of views) {
    g.place(v.x, 0, v.z, v.yaw, v.pitch);
    g.player._applyCamera();
    for (let i = 0; i < 5; i++) g.render(); // settle shadow refit + uploads
    gl.finish();
    const t = [];
    let cpu = 0;
    for (let i = 0; i < frames; i++) {
      const t0 = performance.now();
      g.render();
      const t1 = performance.now();        // JS + GL command submission
      gl.finish();                          // ... plus waiting for the GPU
      cpu += t1 - t0;
      t.push(performance.now() - t0);
    }
    t.sort((a, b) => a - b);
    const mean = t.reduce((a, b) => a + b, 0) / t.length;
    out.push({
      view: v.name,
      meanMs: +mean.toFixed(2),
      cpuMs: +(cpu / frames).toFixed(2),
      p95Ms: +t[Math.floor(0.95 * (t.length - 1))].toFixed(2),
      calls: g._sceneCalls,
    });
  }
  g.setPaused(wasPaused);
  let lights = 0;
  g.scene.traverse((o) => { if (o.isLight && o.layers.test(g.camera.layers)) lights++; });
  const info = g.info();
  const summary = {
    quality: g.getQuality(),
    renderScale: g.pipeline.scale || 1,
    canvas: `${g.renderer.domElement.width}x${g.renderer.domElement.height}`,
    lightsSeenByCamera: lights,
    programs: info.programs,
    textures: info.textures,
    load: window.__loadTimes,
    views: out,
  };
  console.log('[bench]', JSON.stringify(summary));
  return summary;
};
