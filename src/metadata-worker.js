const fs = require('node:fs');
const { parentPort } = require('node:worker_threads');
const { classify } = require('./skeleton-metadata');

// One synchronous read/parse at a time bounds the number of live skeletons
// even when a new scan starts before the previous one has finished.
parentPort.on('message', ({ id, filePath, text }) => {
  try {
    const info = classify(text ?? fs.readFileSync(filePath, 'utf8'));
    parentPort.postMessage({ id, info });
  } catch (error) {
    parentPort.postMessage({ id, error, code: error.code });
  }
});
