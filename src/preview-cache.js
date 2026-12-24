// One cache per renderer. Never retain a player, WebGL texture or drawing context.
(function (root) {
  function createPreviewCache({ maxBytes = 64 * 1024 * 1024, maxImages = 32,
    maxFrames = 512, createImage = () => new Image() } = {}) {
    const images = new Map(), pending = new Map(), frames = new Map();
    let bytes = 0;

    function recent(map, key) {
      const value = map.get(key);
      if (value) {
        map.delete(key);
        map.set(key, value);
      }
      return value;
    }

    // URLs already include file identity and timestamps. Keep the decoded image
    // available for a fresh GPU upload even after the previous context is gone.
    function image(url, name) {
      const hit = recent(images, url);
      if (hit) return Promise.resolve(hit.page);
      if (pending.has(url)) return pending.get(url);
      const page = createImage();
      const loading = new Promise((resolve, reject) => {
        page.onload = () => resolve(page);
        page.onerror = () => reject(Error('Could not decode atlas image: ' + name));
        page.src = url;
      }).then(() => {
        const size = page.naturalWidth * page.naturalHeight * 4;
        if (size > 0 && size <= maxBytes) {
          images.set(url, { page, size });
          bytes += size;
          while (images.size > maxImages || bytes > maxBytes) {
            const oldest = images.keys().next().value;
            bytes -= images.get(oldest).size;
            images.delete(oldest);
          }
        }
        return page;
      }).finally(() => {
        page.onload = page.onerror = null;
        pending.delete(url);
      });
      pending.set(url, loading);
      return loading;
    }

    function bounds(player, animation, mode, measure) {
      const source = (player.config || player.options).previewKey;
      if (!source) return measure();
      const s = player.skeleton;
      const key = JSON.stringify([source, mode, animation?.name, s.skin?.name,
        player.pinnedSkins && [...player.pinnedSkins], s.x, s.y, s.scaleX, s.scaleY]);
      const cached = recent(frames, key);
      if (cached) return { ...cached };
      const frame = measure();
      if (frame && [frame.x, frame.y, frame.width, frame.height].every(Number.isFinite)
          && frame.width > 0 && frame.height > 0) {
        frames.set(key, { x:frame.x, y:frame.y, width:frame.width, height:frame.height });
        if (frames.size > maxFrames) frames.delete(frames.keys().next().value);
      }
      return frame;
    }
    return { image, bounds };
  }
  if (typeof module === 'object' && module.exports) module.exports = { createPreviewCache };
  else root.SpinePreviewCache = createPreviewCache();
})(typeof window === 'undefined' ? null : window);
