// Shared by library playback and the three importer previews.
window.SpinePreviewAssets = (() => {
  // Spine 4.x accepts a per-player downloader. Supply the already parsed inputs
  // through its callbacks, then release our references as each is consumed.
  function downloaderFor(runtime, skeletonUrl, skeleton, atlasUrl, atlasText, textures) {
    const downloader = new runtime.Downloader();
    const inputs = new Map([[skeletonUrl, skeleton], [atlasUrl, atlasText]]);
    function deliver(url, success, error) {
      if (!inputs.has(url)) return error(404, 'Missing preview input: ' + url);
      const data = inputs.get(url);
      inputs.delete(url);
      success(data);
    }
    downloader.downloadJson = downloader.downloadBinary = deliver;
    // Let the player finish constructing its own asset manager before the atlas
    // callback requests pages. This keeps the loader local to this player.
    downloader.downloadText = (...args) => queueMicrotask(() => deliver(...args));
    // The bundled players look up images using the literal, unescaped page name.
    const parent = atlasUrl.slice(0, atlasUrl.lastIndexOf('/') + 1);
    for (const [name, url] of Object.entries(textures)) {
      downloader.rawDataUris[parent + name] = url;
      downloader.rawDataUris[url.split('?')[0]] = url;
    }
    return downloader;
  }

  function createPlayer(runtime, host, options) {
    const player = new runtime.SpinePlayer(host, options);
    const manager = player.assetManager;
    if (!manager) return player;
    window.installPreviewLoop(player);
    const original = manager.loadTexture.bind(manager);
    manager.loadTexture = function (path, success, error) {
      const url = options.downloader.rawDataUris[path];
      if (!url) return original(path, success, error);
      const key = this.start(path);
      window.SpinePreviewCache.image(url, path).then(image => {
        if (player.disposed) return;
        options.prepareImage(image);
        // Keep the runtime's own texture creation and reference counting.
        // 4.3 adds an explicit PMA argument, 4.0/4.1 use textureLoader directly.
        const texture = this.texturePmaInfo ? this.createTexture(key, this.texturePmaInfo[key], image)
          : this.createTexture ? this.createTexture(key, image) : this.textureLoader(image);
        this.success(success, key, texture);
      }).catch(reason => {
        if (!player.disposed) this.error(error, key, reason.message);
      });
    };
    const calculate = player.calculateAnimationViewport.bind(player);
    player.calculateAnimationViewport = function (animation, viewport) {
      const frame = window.SpinePreviewCache.bounds(this, animation, 'player', () => {
        calculate(animation, viewport);
        return this.error ? null : viewport;
      });
      if (frame && frame !== viewport) {
        // Sampling normally resets the pose before the next track is applied.
        if (this.skeleton.setupPose) this.skeleton.setupPose();
        else this.skeleton.setToSetupPose();
        Object.assign(viewport, frame);
      }
    };
    return player;
  }

  async function load(assets, current) {
    const api = window.spineApi;
    const files = await api.readPreviewFiles(assets.skeletonPath, assets.atlasPath);
    if (!current()) return null;
    const { version, atlasText, atlasUrl, skeletonUrl, jsonText } = files;
    if (version.mismatch) return { version };
    const atlas = new window.SpineRuntimeLoader.atlasRuntime.TextureAtlas(atlasText);
    const names = [...new Set(atlas.pages.map(page => page.name))];
    const [runtime, urls] = await Promise.all([
      window.SpineRuntimeLoader.load(version.series),
      api.previewTextureUrls(assets.atlasPath, names)
    ]);
    if (!current()) return null;
    const textures = Object.fromEntries(names.map((name, i) => [name, urls[i]]));
    const prepareImage = window.SpineBlendCompatibility.configure(runtime, textures, atlas.pages);
    const previewKey = JSON.stringify([version.series, files.previewKey, urls]);
    const isJson = jsonText !== undefined;
    const json = isJson ? JSON.parse(jsonText) : null;
    const bytes = isJson ? null : new Uint8Array(files.bytes);
    if (version.kind === 'legacy') {
      return { version, runtime, json, options: { runtime, series: version.series, atlasText, textures, isJson, json, bytes, previewKey, prepareImage } };
    }
    // The player checks the extension case-sensitively, even for .JSON files.
    const key = isJson ? skeletonUrl.replace(/\.json$/i, '.json') : skeletonUrl;
    const downloader = downloaderFor(runtime, key, isJson ? json : bytes, atlasUrl, atlasText, textures);
    return { version, runtime, json, options: { skeleton: key, atlas: atlasUrl, atlasUrl, downloader, previewKey, prepareImage,
      jsonUrl: isJson ? key : undefined, skelUrl: isJson ? undefined : key } };
  }
  return { load, createPlayer };
})();
