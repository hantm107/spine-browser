'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const MANIFEST = 'session.json';
const sessionName = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const key = file => process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function projectFingerprint(project) {
  const stat = await fs.stat(project);
  return `${stat.size}:${stat.mtimeMs}`;
}

async function mapBatches(items, fn) {
  const results = [];
  for (let i = 0; i < items.length; i += 32) results.push(...await Promise.all(items.slice(i, i + 32).map(fn)));
  return results;
}

// Remembers finished editor exports and packed previews so that opening an
// unchanged project again does not run Spine. Each session folder describes
// itself, so removing one only means that its project is built again.
// Cache problems never stop an import.
function createSessionCache({ root, imageFile, imageReferences, settings }) {
  const format = createHash('sha256').update(JSON.stringify(settings)).digest('hex');
  const records = new Map();
  let loaded = false;

  async function load() {
    if (loaded) return;
    loaded = true;
    if (!root) return;
    const folders = async dir => (await fs.readdir(dir, { withFileTypes: true }).catch(() => []))
      .filter(entry => entry.isDirectory() && sessionName.test(entry.name)).map(entry => path.join(dir, entry.name));
    const dirs = (await mapBatches(await folders(root), folders)).flat();
    const found = await mapBatches(dirs, async dir => {
      try {
        const record = JSON.parse(await fs.readFile(path.join(dir, MANIFEST), 'utf8'));
        return record.version === 1 && record.format === format && typeof record.project === 'string'
          ? { ...record, id: path.basename(dir), dir } : null;
      } catch { return null; }
    });
    for (const record of found.filter(Boolean).sort((a, b) => a.savedAt - b.savedAt)) records.set(key(record.project), record);
  }

  async function fileList(dir, names) {
    return mapBatches(names, async name => {
      if (path.basename(name) !== name) throw Error('Invalid saved session file.');
      const stat = await fs.stat(path.join(dir, name));
      return [name, stat.size, stat.mtimeMs];
    });
  }
  const unchanged = async (dir, files) =>
    same(await fileList(dir, files.map(file => file[0])).catch(() => null), files);

  // Only images that the skeletons use matter. Saving an import into Main adds
  // other images beside them. A missing image is recorded so adding it counts.
  async function imageSnapshot(images, names) {
    return mapBatches(names, async name => {
      try {
        const file = await imageFile(images, name), stat = await fs.stat(file);
        return [name, file, stat.size, stat.mtimeMs];
      } catch { return [name, null]; }
    });
  }

  async function write(record) {
    const { id, dir, ...manifest } = record;
    const temporary = path.join(dir, randomUUID() + '.tmp');
    try {
      await fs.writeFile(temporary, JSON.stringify(manifest), { flag: 'wx' });
      await fs.rename(temporary, path.join(dir, MANIFEST));
    } finally { await fs.unlink(temporary).catch(() => {}); }
  }

  async function add(session, started) {
    try {
      const names = [...new Set(session.skeletons.flatMap(s => [...imageReferences(s.data)]))].sort();
      const images = await imageSnapshot(path.join(path.dirname(session.project), 'images'), names);
      // An image edited while Spine was exporting may not match the export.
      if (images.some(image => image[3] >= started)) return;
      const record = { version: 1, format, savedAt: Date.now(), project: session.project, fingerprint: session.fingerprint,
        spineVersion: session.version, warnings: session.warnings, images, previews: {},
        exports: await fileList(path.join(session.dir, 'original'), session.skeletons.map(s => path.basename(s.file))),
        id: session.id, dir: session.dir };
      await load();
      records.set(key(session.project), record);
      await write(record);
    } catch (error) { console.error('Could not save the import session:', error.message); }
  }

  async function addPreview(session, skeleton) {
    try {
      const record = records.get(key(session.project));
      if (record?.id !== session.id) return;
      // Packing reads the images later than the export did.
      if (!same(await imageSnapshot(session.images, record.images.map(image => image[0])), record.images)) {
        records.delete(key(session.project));
        await fs.unlink(path.join(record.dir, MANIFEST)).catch(() => {});
        return;
      }
      const dir = path.dirname(session.preview.get(skeleton).atlasPath);
      const names = (await fs.readdir(dir, { withFileTypes: true })).filter(entry => entry.isFile()).map(entry => entry.name);
      record.previews[skeleton] = { folder: path.basename(dir), files: await fileList(dir, names) };
      await write(record);
    } catch (error) { console.error('Could not save the import preview:', error.message); }
  }

  async function reopen(project, sessions) {
    try {
      await load();
      const record = records.get(key(project));
      if (!record || await projectFingerprint(project) !== record.fingerprint) return null;
      const exported = path.join(record.dir, 'original'), images = path.join(path.dirname(project), 'images');
      if (!await unchanged(exported, record.exports)) return null;
      if (!same(await imageSnapshot(images, record.images.map(image => image[0])), record.images)) return null;
      const preview = new Map();
      for (const [name, saved] of Object.entries(record.previews)) {
        if (path.basename(saved.folder) !== saved.folder) continue;
        const dir = path.join(record.dir, saved.folder);
        if (await unchanged(dir, saved.files)) {
          preview.set(name, { skeletonPath: path.join(dir, 'preview.json'), atlasPath: path.join(dir, 'preview.atlas'), version: record.spineVersion });
        }
      }
      const open = sessions.get(record.id);
      if (open) { open.preview = preview; return open; }
      const skeletons = await Promise.all(record.exports.map(async ([name]) => {
        const file = path.join(exported, name);
        return { name: path.basename(name, path.extname(name)), file,
          data: JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '')) };
      }));
      return { id: record.id, version: record.spineVersion, dir: record.dir, skeletons, warnings: record.warnings,
        fingerprint: record.fingerprint, conversion: new Map(), preview };
    } catch { return null; }
  }

  return { add, addPreview, reopen };
}

module.exports = { createSessionCache, projectFingerprint };
