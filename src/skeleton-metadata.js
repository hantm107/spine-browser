const fs = require('node:fs/promises');
const { Worker } = require('node:worker_threads');

// Small exports cost less to parse locally than to send through a worker.
const WORKER_THRESHOLD = 1024 * 1024;
const IDLE_MS = 30000;
let reader;

function classify(text) {
  const data = JSON.parse(text.replace(/^\uFEFF/, ''));
  const version = data?.skeleton?.spine;
  const inferredLegacy = !!(!version && Array.isArray(data?.bones) && data.bones.length > 0
    && data.bones.every(b => typeof b.name === 'string') && Array.isArray(data.slots)
    && data.skins && !Array.isArray(data.skins) && typeof data.skins === 'object'
    && data.animations && typeof data.animations === 'object');
  // Never copy arbitrary JSON subtrees from malformed version fields.
  return {
    fileVersion: typeof version === 'string' && version ? version : null,
    isSkeleton: Array.isArray(data?.bones) && (typeof version === 'string' || inferredLegacy),
    inferredLegacy
  };
}

function startReader() {
  const worker = new Worker(require.resolve('./metadata-worker'));
  const jobs = new Map();
  let nextId = 0, idle;
  function stop(error) {
    if (reader !== submit) return;
    reader = undefined;
    clearTimeout(idle);
    for (const { reject } of jobs.values()) reject(error);
    jobs.clear();
  }
  worker.once('error', stop);
  worker.once('exit', code => stop(Error('Skeleton metadata worker exited with code ' + code)));
  worker.on('message', ({ id, info, error, code }) => {
    const job = jobs.get(id);
    jobs.delete(id);
    if (error) {
      if (code) error.code = code;
      job.reject(error);
    } else job.resolve(info);
    if (!jobs.size) {
      worker.unref();
      idle = setTimeout(() => {
        stop();
        worker.terminate();
      }, IDLE_MS).unref();
    }
  });
  function submit(filePath, text) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      worker.postMessage({ id, filePath, text });
      clearTimeout(idle);
      worker.ref();
      jobs.set(id, { resolve, reject });
    });
  }
  return submit;
}

async function readMetadata(filePath, size, text) {
  // Scans send only a path. Preview callers may already have the full text.
  if (text === undefined && size === undefined) text = await fs.readFile(filePath, 'utf8');
  if ((size ?? text.length) >= WORKER_THRESHOLD) {
    reader ??= startReader();
    return reader(filePath, text);
  }
  return classify(text ?? await fs.readFile(filePath, 'utf8'));
}

module.exports = { classify, readMetadata };
