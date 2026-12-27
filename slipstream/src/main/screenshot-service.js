const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const TEMP_DIR = path.join(os.tmpdir(), `slipstream-${process.getuid?.() ?? 'user'}`, 'screenshots');

function ensureTempDir() {
  fs.mkdirSync(TEMP_DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(TEMP_DIR, 0o700);
}

function getTempDir() {
  ensureTempDir();
  return TEMP_DIR;
}

function outputPath() {
  return path.join(getTempDir(), `screenshot-${crypto.randomUUID()}.png`);
}

function cancelError() {
  const error = new Error('Capture cancelled by user');
  error.isCancellation = true;
  return error;
}

function captureRegion(outPath, { signal } = {}) {
  return new Promise((resolve, reject) => {
    const filePath = outPath || outputPath();
    let settled = false;
    let child;
    const cleanupFile = () => {
      try { fs.unlinkSync(filePath); } catch (_) { /* nothing to clean */ }
    };
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener?.('abort', onAbort);
      callback(value);
    };
    const onAbort = () => {
      child?.kill('SIGTERM');
      cleanupFile();
      finish(reject, cancelError());
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }
    child = execFile('/usr/sbin/screencapture', ['-i', '-x', '-t', 'png', filePath], { timeout: 120000 }, (error) => {
      if (error) {
        cleanupFile();
        if (signal?.aborted || error.code === 1) return finish(reject, cancelError());
        if (error.killed) return finish(reject, Object.assign(new Error('Screenshot selection timed out'), { code: 'capture-timeout' }));
        return finish(reject, new Error(`screencapture failed: ${error.message}`));
      }
      // Escape can exit screencapture successfully without creating a file.
      try {
        if (!fs.statSync(filePath).size) { cleanupFile(); return finish(reject, cancelError()); }
      } catch (fileError) {
        if (fileError.code === 'ENOENT') return finish(reject, cancelError());
        return finish(reject, fileError);
      }
      finish(resolve, filePath);
    });
  });
}

function cleanup() {
  try { fs.rmSync(TEMP_DIR, { recursive: true, force: true }); } catch (_) { /* best effort */ }
}

async function captureReadingRegion(outPath, { signal, onMode, defaultMode, inMemory = false } = {}) {
  const image = await require('./capture-overlay').selectRegion({ signal, onMode, defaultMode });
  if (signal?.aborted) throw cancelError();
  if (inMemory) return image;
  const filePath = outPath || outputPath();
  try { fs.writeFileSync(filePath, image, { mode: 0o600 }); }
  catch (error) { try { fs.unlinkSync(filePath); } catch { /* no partial file */ } throw error; }
  return filePath;
}

module.exports = {
  captureRegion,
  captureSelectedRegion: captureRegion,
  captureReadingRegion,
  cleanup,
  getTempDir,
};
