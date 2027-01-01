'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { readBackup } = require('./database-backup');

const DAY = 24 * 60 * 60 * 1000;
const sessionName = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const recovered = name => name.startsWith('recovered-') && sessionName.test(name.slice(10));
const key = file => process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
const protectedSession = (keep, name) => keep.has('*') || keep.has(process.platform === 'win32' ? name.toLowerCase() : name);

// Include keys too: legacy bookmarks may consist solely of an absolute ID
// mapped to true. Also keep missing files and nested related-file records.
function collectPaths(value, paths) {
  if (typeof value === 'string' && path.isAbsolute(value)) paths.add(value);
  if (value && typeof value === 'object') {
    for (const [name, child] of Object.entries(value)) {
      if (path.isAbsolute(name)) paths.add(name);
      collectPaths(child, paths);
    }
  }
}

async function references(userData, sources) {
  const paths = new Set();
  collectPaths(sources, paths);
  const backups = path.join(userData, 'library-backups');
  const names = await fs.readdir(backups).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const name of names) {
    if (/^before-restore-.*\.json$/i.test(name)) collectPaths((await readBackup(path.join(backups, name))).data, paths);
  }
  const root = key(path.join(userData, 'import-workspace'));
  const keep = new Set();
  function protect(file) {
    const relative = path.relative(root, key(file));
    if (!relative) keep.add('*');
    const name = relative.split(path.sep)[0];
    if (sessionName.test(name)) keep.add(name);
  }
  for (const file of paths) {
    protect(file);
    // Resolve existing aliases, including directory junctions.
    try { protect(await fs.realpath(file)); }
    catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
    }
  }
  return keep;
}

async function checkRoot(root) {
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() ||
      key(await fs.realpath(root)) !== key(path.join(await fs.realpath(path.dirname(root)), 'import-workspace'))) {
    throw Error('The import workspace must be a regular folder inside this profile.');
  }
}

// Recognize only the importer’s own layout. An unexpected project, a saved
// result beside a reconstructed Main, or a link protects the entire session.
async function inspectSession(root, name, cutoff) {
  if (!sessionName.test(name)) return null;
  const folder = path.join(root, name);
  const digest = createHash('sha256');
  let bytes = 0, recognized = false;
  async function visit(dir, parts, recoveredAt) {
    const entries = (await fs.readdir(dir)).sort();
    const stats = new Map();
    for (let i = 0; i < entries.length; i += 32) {
      const batch = entries.slice(i, i + 32);
      const results = await Promise.all(batch.map(n => fs.lstat(path.join(dir,n), { bigint:true })));
      batch.forEach((n, j) => stats.set(n,results[j]));
    }
    const inspection = parts.length === 1 && sessionName.test(parts[0]);
    const workingCopy = parts.length === 1 && recovered(parts[0]);
    const verified = parts.length === 2 && parts[0] === 'verified-output' && /^Spine-Import-.+-[a-f0-9]{8}$/i.test(parts[1]);
    if (workingCopy) recoveredAt = stats.get('RECOVERY.txt')?.mtimeNs;
    for (const [file, stat] of stats) {
      if (Number(stat.mtimeMs) >= cutoff || stat.isSymbolicLink()) return false;
      digest.update(JSON.stringify([parts,file,String(stat.ino),String(stat.size),String(stat.mtimeNs),String(stat.ctimeNs)]));
      if (stat.isDirectory()) {
        if (!parts.length && !sessionName.test(file) && !recovered(file) && file !== 'verified-output') return false;
        if (file.startsWith('Spine-Import-') && parts[0] !== 'verified-output') return false;
        if (inspection && !/^(original$|preview-|converted-|merged-)/.test(file)) return false;
        if (workingCopy && file !== 'images') return false;
        if (parts.length === 1 && parts[0] === 'verified-output' && !/^Spine-Import-.+-[a-f0-9]{8}$/i.test(file)) return false;
        if (!await visit(path.join(dir,file), [...parts,file], recoveredAt)) return false;
      } else {
        if (!stat.isFile() || !parts.length || /\.import-report\.json$/i.test(file)) return false;
        if (inspection && file !== 'export-settings.json' && file !== 'session.json') return false;
        if (inspection || (workingCopy && file === 'RECOVERY.txt')) recognized = true;
        if (recoveredAt && stat.mtimeNs > recoveredAt) return false;
        if (workingCopy && !/^(RECOVERY\.txt|recovered-input\.json|.+\.spine)$/i.test(file)) return false;
        if (file === 'import-report.json') {
          // Only staging copies created for "beside Main" are disposable.
          if (!verified || stat.size > 32n * 1024n * 1024n) return false;
          const report = JSON.parse(await fs.readFile(path.join(dir,file),'utf8'));
          if (report.outputMode !== 'mainFolder') return false;
        }
        if (/\.spine$/i.test(file)) {
          const note = workingCopy ? stats.get('RECOVERY.txt')
            : verified && file === 'Merged.spine' ? stats.get('import-report.json') : null;
          if (!note?.isFile() || stat.mtimeNs > note.mtimeNs) return false;
        }
        bytes += Number(stat.size);
      }
    }
    return true;
  }
  const stat = await fs.lstat(folder, { bigint:true });
  if (!stat.isDirectory() || Number(stat.mtimeMs) >= cutoff || !await visit(folder, []) || !recognized) return null;
  const fingerprint = digest.update([stat.ino, stat.mtimeNs, stat.ctimeNs].join(':')).digest('hex');
  return { name, bytes, fingerprint };
}

async function scanSessions(userData, keep, cutoff) {
  const root = path.join(userData, 'import-workspace');
  const candidates = [];
  let skipped = 0;
  try { await checkRoot(root); }
  catch (error) {
    if (error.code === 'ENOENT') return { candidates, skipped };
    throw error;
  }
  for (const name of await fs.readdir(root)) {
    const session = protectedSession(keep, name) ? null : await inspectSession(root, name, cutoff).catch(() => null);
    if (session) candidates.push(session);
    else skipped++;
  }
  return { candidates, skipped };
}

async function recycleSessions(userData, candidates, keep, cutoff, trash) {
  const root = path.join(userData, 'import-workspace');
  let moved = 0, bytes = 0, skipped = 0, failed = 0;
  for (const session of candidates) {
    try {
      await checkRoot(root);
      const fresh = protectedSession(keep, session.name) ? null : await inspectSession(root, session.name, cutoff);
      if (!fresh || fresh.fingerprint !== session.fingerprint) {
        skipped++;
        continue;
      }
      await checkRoot(root);
      const target = path.join(root,fresh.name);
      const stat = await fs.lstat(target);
      if (!stat.isDirectory() || key(await fs.realpath(target)) !== key(path.join(await fs.realpath(root), fresh.name))) {
        skipped++;
        continue;
      }
      // Never fall back to permanent deletion when the OS refuses to recycle.
      await trash(target);
      moved++;
      bytes += fresh.bytes;
    } catch { failed++; }
  }
  return { moved, bytes, skipped, failed };
}

module.exports = { DAY, references, scanSessions, recycleSessions };
