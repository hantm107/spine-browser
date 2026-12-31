const assert = require('node:assert/strict');

// Exercise the real player and controls, including visibility changes even
// when the Electron test window disables Chromium background throttling.
module.exports = async function checkPreviewLoop(evaluate) {
  const result = await evaluate(`(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const frames = async n => { while (n--) await new Promise(requestAnimationFrame); };
    const player = activePlayer, renderer = player.sceneRenderer;
    const original = renderer.drawSkeleton, width = player.canvas.style.width;
    const pause = document.getElementById('playPauseBtn');
    const time = playbackControls.currentTime;
    let draws = 0;
    renderer.drawSkeleton = function(...args) { draws++; return original.apply(this, args); };
    try {
      player.paused = true;
      // The bundled 4.x loading screen still needs its final fade.
      if (player.loadingScreen) await wait(1600);
      await frames(5);
      draws = 0;
      await frames(6);
      const idle = draws, before = time();
      document.getElementById('nextFrameBtn').click();
      await frames(4);
      const stepped = draws === 1 && time() !== before && pause.getAttribute('aria-label') === 'Play';
      const position = time(), previousWidth = player.canvas.width;
      draws = 0;
      player.canvas.style.width = '75%';
      await frames(5);
      const resized = draws > 0 && player.canvas.width !== previousWidth && time() === position;
      player.canvas.style.width = width;
      await frames(5);
      pause.click();
      await frames(8);
      const resumed = !player.paused && time() > position;
      Object.defineProperty(document, 'hidden', { configurable:true, value:true });
      document.dispatchEvent(new Event('visibilitychange'));
      draws = 0;
      const hiddenTime = time();
      await frames(8);
      const hidden = !draws && time() === hiddenTime;
      delete document.hidden;
      Object.defineProperty(document, 'hasFocus', { configurable:true, value:() => false });
      const start = performance.now();
      document.dispatchEvent(new Event('visibilitychange'));
      await wait(250);
      const background = draws > 0 && draws <= Math.ceil((performance.now()-start)*.03)+1 &&
        time() > hiddenTime && !player.paused;
      return { idle, stepped, resized, resumed, hidden, background };
    } finally {
      delete document.hidden;
      delete document.hasFocus;
      renderer.drawSkeleton = original;
      player.canvas.style.width = width;
      document.dispatchEvent(new Event('visibilitychange'));
    }
  })()`);
  assert.deepEqual(result, { idle:0, stepped:true, resized:true, resumed:true, hidden:true, background:true });
};
