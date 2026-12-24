const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const { detectSpineFileCompatibility } = require('./project-assets');

async function readText(file) {
  return (await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '');
}

async function readPreviewFiles(skeletonPath, atlasPath) {
  const isJson = /\.json$/i.test(skeletonPath);
  const jsonText = isJson ? await readText(skeletonPath) : undefined;
  const version = await detectSpineFileCompatibility(skeletonPath, jsonText);
  if (version.mismatch) return { version };
  const [atlasText, binary] = await Promise.all([
    readText(atlasPath), isJson ? null : fs.readFile(skeletonPath)
  ]);
  // A small Buffer can share a larger allocation. Only send the file's bytes.
  const bytes = binary && (binary.byteLength === binary.buffer.byteLength
    ? binary.buffer : binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength));
  // Import previews can overwrite the same paths. Identify the actual contents
  // already read, without rereading files or relying on timestamp precision.
  const previewKey = createHash('sha256').update(jsonText ?? binary).update('\0')
    .update(atlasText).digest('hex');
  return { version, atlasText, jsonText, bytes, previewKey,
    skeletonUrl: pathToFileURL(skeletonPath).href, atlasUrl: pathToFileURL(atlasPath).href };
}

async function textureUrls(atlasPath, names) {
  return Promise.all(names.map(async name => {
    const file = path.resolve(path.dirname(atlasPath), name);
    const stat = await fs.stat(file, { bigint: true });
    if (!stat.isFile()) throw Error('Invalid atlas page: ' + name);
    const url = pathToFileURL(file);
    // Chromium loads the image directly. A replacement needs a fresh cache key.
    url.search = [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('-');
    return url.href;
  }));
}

function registerPreviewFiles(ipcMain) {
  ipcMain.handle('read-preview-files', (_, skeleton, atlas) => readPreviewFiles(skeleton, atlas));
  ipcMain.handle('preview-texture-urls', (_, atlas, names) => textureUrls(atlas, names));
}

module.exports = { registerPreviewFiles, readPreviewFiles, textureUrls };
