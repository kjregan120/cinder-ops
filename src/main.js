import * as THREE from 'three';
import { Game } from './core/Game.js';
import { Shell } from './ui/Menu.js';

function wantsAutostart() {
  try {
    const q = new URLSearchParams(location.search);
    if (q.has('autostart') && q.get('autostart') !== '0') return true;
  } catch { /* ignore */ }
  return /(^|[#&])manual(&|$)/.test(location.hash);
}

/* ?coldshaders: make every shader source unique for this page load so the
 * browser's compiled-shader cache misses, the way it does for a first-time
 * visitor or after an update. For measuring load time only. */
if (/[?&]coldshaders\b/.test(location.search)) {
  THREE.ShaderChunk.common = `// cold ${Math.random()}\n${THREE.ShaderChunk.common}`;
}

async function boot() {
  const shell = new Shell();
  const game = new Game(document.getElementById('view'));
  game.manual = /(^|[#&])manual(&|$)/.test(location.hash);
  const autostart = wantsAutostart();

  /* Load-phase timing: each progress label marks the start of a phase.
   * Read window.__loadTimes in the console (or tools/bench.js) to see
   * where the loader spends its time. Times are ms since navigation. */
  const loadTimes = [];
  window.__loadTimes = loadTimes;
  await game.init({
    onProgress: (p) => {
      loadTimes.push({ label: p.label, t: Math.round(performance.now()) });
      shell.setProgress(p.pct, p.label);
    },
    uncapped: autostart,
  });

  window.__game = game;
  window.THREE = THREE;
  game.attachShell(shell);

  if (autostart) game.skipMenu();
  else {
    game.begin();
    shell.showMenu({ resume: false });
  }
  return game;
}

boot();
