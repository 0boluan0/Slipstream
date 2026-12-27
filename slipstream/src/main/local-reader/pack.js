'use strict';

const { existsSync } = require('node:fs');
const { verifyFiles, verifyGroups } = require('../model-files');
const os = require('node:os');
const path = require('node:path');
const manifest = require('./pack.json');

const handwriting = require('./handwriting.json');
const formula = require('./handwritten-formula.json');
const unimumer = require('./unimumer.json');
const modelsDir = path.join(os.homedir(), 'Library', 'Application Support', 'Slipstream Models');
const packDir = path.join(modelsDir, 'Qwen3-VL-4B-v1');
const handwritingDir = path.join(modelsDir, 'PaddleOCR-VL-1.6-v1');
const formulaDir = path.join(modelsDir, 'GLM-OCR-v1');
const unimumerDir = path.join(modelsDir, 'Uni-MuMER-Qwen3-VL-2B-v1');
const supported = process.platform === 'darwin' && process.arch === 'arm64' && Number.parseInt(os.release(), 10) >= 23;
const failed = () => new Error('local-reader-integrity');

function packPresent() {
  // Only a UI hint. Never execute a file on the strength of its name.
  return supported && existsSync(path.join(packDir, 'runtime', 'llama-server'))
    && Object.keys(manifest.weights).every(name => existsSync(path.join(packDir, name)));
}

function handwritingPresent() {
  return packPresent() && Object.keys(handwriting.weights).every(name => existsSync(path.join(handwritingDir, name)));
}

function formulaPresent() {
  return handwritingPresent() && Object.keys(formula.weights).every(name => existsSync(path.join(formulaDir, name)));
}

function unimumerPresent() {
  return handwritingPresent() && Object.keys(unimumer.weights).every(name => existsSync(path.join(unimumerDir, name)));
}

function verifyPack(dir = packDir, options = {}) {
  return verify(dir, manifest, dir, options.signal);
}

// Only the two weights are additional. Never execute anything from this
// directory. Check the same pinned, exact runtime before either model starts.
function verifyHandwriting(dir = handwritingDir, options = {}) {
  return verify(dir, handwriting, packDir, options.signal);
}

function verifyFormula(dir = formulaDir, options = {}) {
  return verify(dir, formula, packDir, options.signal);
}

function verifyUniMumer(dir = unimumerDir, options = {}) {
  return verify(dir, unimumer, packDir, options.signal);
}

async function verify(dir, pack, base, signal) {
  if (!supported) throw new Error('local-reader-unsupported');
  const runtime = path.join(base, 'runtime');
  try {
    await verifyGroups([
      { dir, files: pack.weights },
      // The server loads adjacent libraries. Reject any extra files there.
      { dir: runtime, files: manifest.runtime, exact: true },
    ], signal);
  } catch {
    signal?.throwIfAborted();
    throw failed();
  }
  const [weights, vision] = Object.keys(pack.weights);
  return {
    executable: path.join(runtime, 'llama-server'),
    weights: path.join(dir, weights),
    vision: path.join(dir, vision),
  };
}

module.exports = {
  supported, packDir, packPresent, verifyFiles, verifyPack, manifest,
  handwritingDir, handwritingPresent, verifyHandwriting, handwriting,
  formulaDir, formulaPresent, verifyFormula, formula,
  unimumerDir, unimumerPresent, verifyUniMumer, unimumer,
};
