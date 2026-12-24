// One frame loop per preview, including its timeline and any live fitting.
// The 4.x player queues its first draw in its constructor. All bundled versions
// accept drawFrame(false) to draw once without scheduling another callback.
window.installPreviewLoop = function (player) {
  const draw = player.drawFrame.bind(player);
  const dispose = player.dispose.bind(player);
  let paused = player.paused, stopped = false, frame = null, resetTime = false;
  let lastDraw = -Infinity, loadedAt;

  function request() {
    if (!stopped && !document.hidden && frame === null) frame = requestAnimationFrame(tick);
  }

  function tick(now) {
    frame = null;
    if (stopped || document.hidden) return;
    // A visible window behind another app still plays at normal speed.
    if (!paused && !document.hasFocus() && now - lastDraw < 1000 / 30) {
      request();
      return;
    }
    render(now);
  }

  function render(now) {
    if (stopped || document.hidden || player.error) return;
    if (resetTime) {
      // Neither runtime should advance through time spent paused or hidden.
      if (player.time) player.time.update();
      else player.lastTime = performance.now();
      resetTime = false;
    }
    lastDraw = typeof now === 'number' ? now : performance.now();
    draw(false);
    if (stopped || player.error) return;
    player.onPreviewFrame?.();
    if (!player.skeleton) return request();
    loadedAt ??= lastDraw;
    // Let the bundled loading overlay and viewport transition finish even
    // when playback was paused immediately after the skeleton arrived.
    const fading = player.loadingScreen?.fadeOut <= 1 && lastDraw - loadedAt < 1500;
    // Importer auto-fit sets both viewports to the same frame immediately.
    const moving = player.previousViewport && player.previousViewport !== player.currentViewport &&
      lastDraw - player.viewportTransitionStart < player.config.viewport.transitionTime * 1000;
    if (!paused || fading || moving) request();
  }

  function visibilityChanged() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    resetTime = true;
    request();
  }

  // Both runtime controls and app controls can assign paused directly.
  // Assigning true again also requests a redraw of a newly edited pose.
  Object.defineProperty(player, 'paused', {
    configurable: true, enumerable: true,
    get: () => paused,
    set(value) {
      if (paused && !value) resetTime = true;
      paused = value;
      request();
    }
  });
  player.drawFrame = render;
  player.requestPreviewFrame = request;
  const resize = new ResizeObserver(request);
  resize.observe(player.canvas);
  player.canvas.addEventListener('webglcontextrestored', request);
  document.addEventListener('visibilitychange', visibilityChanged);
  player.dispose = () => {
    if (stopped) return;
    stopped = true;
    if (frame !== null) cancelAnimationFrame(frame);
    resize.disconnect();
    player.canvas.removeEventListener('webglcontextrestored', request);
    document.removeEventListener('visibilitychange', visibilityChanged);
    player.onPreviewFrame = null;
    dispose();
  };
};
