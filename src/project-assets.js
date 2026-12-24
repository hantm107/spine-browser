const fs = require('node:fs/promises');
const path = require('node:path');
const runtimeVersion = require('@esotericsoftware/spine-player/package.json').version;
const runtimeCatalog = require('./runtime-catalog');
const { readMetadata } = require('./skeleton-metadata');

function versionSeries(version) {
  if (typeof version !== 'string') return null;
  // Converted JSON records its target first, followed by source-version history.
  // Keep the full label in fileVersion; only runtime selection needs the target.
  return version.trim().match(/^(\d+\.\d+)(?:\.\d+)?(?:-beta)?(?:-from-\d+\.\d+(?:\.\d+)?(?:-beta)?)*$/)?.[1] || null;
}

function binaryHeaderVersion(bytes) {
  let offset=0;
  function string(){let length=0,shift=0,byte;do{if(offset>=bytes.length||shift>28)throw Error('Invalid binary header.');byte=bytes[offset++];length|=(byte&127)<<shift;shift+=7;}while(byte&128);if(length<=1)return '';length--;if(length<0||offset+length>bytes.length)throw Error('Invalid binary header.');const value=bytes.subarray(offset,offset+length).toString('utf8');offset+=length;return value;}
  const valid=value=>/^\d+\.\d+(?:\.\d+)?(?:-beta)?$/.test(value);
  try{string();const value=string();if(valid(value))return value;}catch{}
  // Spine 4.x stores its hash as eight bytes rather than a string.
  offset=8;try{const value=string();return /^4\./.test(value)&&valid(value)?value:null;}catch{return null;}
}

// Keep filenames and classification only. Skeletons and texture data can be large.
const directories = new Map();
const MAX_DIRECTORIES = 1024;
const stem = file => path.basename(file, path.extname(file)).toLowerCase();

async function directoryStamp(dir) {
  const stat = await fs.stat(dir, { bigint: true });
  // A create and a delete can land on the same Windows filesystem tick.
  // Recheck listings captured during the timestamp's resolution window,
  // even if the next lookup happens much later (FAT can round to 2 s).
  return { key: [stat.ino, stat.mtimeNs, stat.ctimeNs].join(':'),
    stable: Date.now() - Number(stat.mtimeMs) > 2000 };
}

function indexDirectory(dir, entries, stamp) {
  const index = { stamp, exports: new Map(), atlases: new Map(), metadata: new Map() };
  const atlases = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const name = entry.name;
    if (/\.atlas(?:\.txt)?$/i.test(name)) atlases.push(name);
    const ext = path.extname(name).toLowerCase();
    if (ext !== '.json' && ext !== '.skel') continue;
    const key = stem(name);
    if (!index.exports.has(key)) index.exports.set(key, {});
    index.exports.get(key)[ext] ??= name;
  }
  // Unity uses .atlas.txt; prefer an ordinary atlas when both forms exist.
  atlases.sort((a, b) => Number(/\.txt$/i.test(a)) - Number(/\.txt$/i.test(b)) || a.localeCompare(b));
  for (const name of atlases) {
    const key = name.replace(/\.atlas(?:\.txt)?$/i, '').toLowerCase();
    if (!index.atlases.has(key)) index.atlases.set(key, name);
  }
  directories.delete(dir);
  directories.set(dir, index);
  if (directories.size > MAX_DIRECTORIES) directories.delete(directories.keys().next().value);
  return index;
}

async function lookupDirectory(dir) {
  const stamp = await directoryStamp(dir);
  const cached = directories.get(dir);
  if (cached?.stamp.key === stamp.key && cached.stamp.stable) {
    directories.delete(dir);
    directories.set(dir, cached);
    return cached;
  }
  const index = indexDirectory(dir, await fs.readdir(dir, { withFileTypes: true }), stamp);
  // Retain the scan's JSON classifications. Each is independently checked
  // against its own file metadata before use.
  if (cached?.stamp.key === stamp.key) index.metadata = cached.metadata;
  return index;
}

async function jsonMetadata(filePath, index, stats, text) {
  // Editing a file in place need not change the parent directory timestamp.
  const name = path.basename(filePath);
  const cached = index?.metadata.get(name);
  if (index) stats ??= await fs.stat(filePath);
  const stamp = stats && [stats.ino, stats.size, stats.mtimeMs, stats.ctimeMs].join(':');
  if (cached && cached.stamp === stamp) return cached;
  const info = { stamp, ...await readMetadata(filePath, stats?.size, text) };
  index?.metadata.set(name, info);
  return info;
}

async function readSpineVersionFromFile(filePath) {
  if (path.extname(filePath).toLowerCase() === '.json') {
    return (await jsonMetadata(filePath, directories.get(path.dirname(filePath)))).fileVersion;
  }
  if (path.extname(filePath).toLowerCase() !== '.skel') return null;
  const handle = await fs.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(512);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return binaryHeaderVersion(buffer.subarray(0,bytesRead));
  } finally { await handle.close(); }
}

async function detectSpineFileCompatibility(filePath, jsonText) {
  const { fileVersion, inferredLegacy } = /\.json$/i.test(filePath || '')
    ? await jsonMetadata(filePath, directories.get(path.dirname(filePath)), undefined, jsonText)
    : { fileVersion: filePath ? await readSpineVersionFromFile(filePath) : null, inferredLegacy: false };
  const series = inferredLegacy ? '2.1' : versionSeries(fileVersion);
  const descriptor = runtimeCatalog[series];
  return { fileVersion, series, runtimeVersion: descriptor?.runtime === 'modern' ? runtimeVersion : descriptor?.version || null,
    runtime: descriptor?.runtime || null, kind: descriptor?.kind || null,
    inferredLegacy: !!inferredLegacy, mismatch: !descriptor, supportedVersions: Object.keys(runtimeCatalog) };
}

async function scanDirectory(folderPath) {
  const projects = [], warnings = [];
  async function walk(dir, isRoot = false) {
    let entries, index;
    try {
      // Explicit rescans always rebuild the index, even on coarse timestamp filesystems.
      const stamp = await directoryStamp(dir);
      entries = await fs.readdir(dir, { withFileTypes: true });
      index = indexDirectory(dir, entries, stamp);
    } catch (error) {
      if (isRoot) throw error;
      warnings.push({ path: dir, message: error.message });
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!['node_modules', '.git', '.temp'].includes(entry.name)) await walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!['.spine', '.skel', '.json'].includes(ext)) continue;
      try {
        const stats = await fs.stat(fullPath);
        if (ext === '.json' && !(await jsonMetadata(fullPath, index, stats)).isSkeleton) continue;
        const relativePath = path.relative(folderPath, fullPath).replace(/\\/g, '/');
        const folder = path.posix.dirname(relativePath);
        projects.push({ id: fullPath, fullPath, name: path.basename(entry.name, path.extname(entry.name)),
          fileName: entry.name, relativePath, folder: folder === '.' ? '(root)' : folder,
          size: stats.size, modified: stats.mtimeMs, isDirectSpineFile: ext === '.spine' });
      } catch (error) {
        if (!(error instanceof SyntaxError)) warnings.push({ path: fullPath, message: error.message });
      }
    }
  }
  await walk(folderPath, true);
  projects.sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name) || a.fileName.localeCompare(b.fileName));
  return { projects, warnings };
}

async function findSkeletonAssetPair(filePath) {
  const dir = path.dirname(filePath), ext = path.extname(filePath).toLowerCase();
  const index = await lookupDirectory(dir);
  const missing = { skeletonPath: null, atlasPath: null,
    reason: 'No unambiguous matching .skel/.json and .atlas or .atlas.txt pair was found in this folder.' };
  if (!index.atlases.size) return missing;

  async function validJson(files) {
    const name = files?.['.json'];
    if (!name) return null;
    const info = await jsonMetadata(path.join(dir, name), index).catch(() => null);
    return info?.isSkeleton ? name : null;
  }
  const preferred = files => files?.['.skel'] || validJson(files);
  const exact = index.exports.get(stem(filePath));
  let skeleton;
  if (ext === '.spine') skeleton = await preferred(exact);
  else if (ext === '.json') skeleton = await validJson(exact);
  else if (ext === '.skel') skeleton = exact?.['.skel'];
  if (!skeleton && ext !== '.spine') return missing;

  let atlas = skeleton && index.atlases.get(stem(skeleton));
  if (!atlas) {
    // Only numbered projects and differently named atlases need a uniqueness
    // check. A JSON and a binary with the same stem count as one export.
    if (skeleton && index.atlases.size !== 1) return missing;
    let sole;
    for (const files of index.exports.values()) {
      const candidate = await preferred(files);
      if (!candidate) continue;
      if (sole) return missing;
      sole = candidate;
    }
    skeleton ||= sole;
    if (!skeleton) return missing;
    atlas = index.atlases.get(stem(skeleton));
    if (!atlas && index.atlases.size === 1) atlas = index.atlases.values().next().value;
    if (!atlas) return missing;
  }

  let fallbackReason;
  if (/\.skel$/i.test(skeleton) && index.exports.get(stem(skeleton))?.['.json']) {
    const binary = await detectSpineFileCompatibility(path.join(dir, skeleton));
    if (binary.mismatch) {
      const json = await validJson(index.exports.get(stem(skeleton)));
      if (json && !(await detectSpineFileCompatibility(path.join(dir, json))).mismatch) {
        fallbackReason = `Previewing ${json}; ${skeleton} has an unsupported or unknown binary version.`;
        skeleton = json;
      }
    }
  }
  return { skeletonPath: path.join(dir, skeleton), atlasPath: path.join(dir, atlas), ...(fallbackReason ? { fallbackReason } : {}) };
}

module.exports = { versionSeries, binaryHeaderVersion,readSpineVersionFromFile, detectSpineFileCompatibility, scanDirectory, findSkeletonAssetPair };
