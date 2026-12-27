'use strict';

// Electron utility process. It receives small numeric buffers, never a
// screenshot path, app settings, source text or an online service client.
const path = require('node:path');
const { readFile } = require('node:fs/promises');
const { verifyFiles } = require('./model-files');
const engine = require('./formula-engine');
const { formulaFailure } = require('./formula-errors');
const { files } = require('./local-formula-models.json');
const { recognizeCrop, tokenDecoder } = require('./formula-decoder');
const { detectorSide, cropSide, detectorTensorData, cropTensorData } = require('./formula-pixels');

const dir = process.argv[2];
const options = { executionProviders: ['cpu'], intraOpNumThreads: 4, interOpNumThreads: 1 };
const model = {};

async function verify(names) {
  const entries = names.map(name => [name, files.find(file => file.name === name)]);
  try { await verifyFiles(dir, Object.fromEntries(entries)); }
  catch (error) {
    if (error.code === 'ENOENT') throw error;
    throw new Error('formula-model-integrity');
  }
}

async function detect({ width, height, data }) {
  const side = detectorSide;
  if (!model.detector) {
    await verify(['detector.onnx']);
    model.ort = engine.load();
    // Do not keep a high-water arena for a large detector run.
    model.detector = await model.ort.InferenceSession.create(path.join(dir, 'detector.onnx'),
      { ...options, enableCpuMemArena: false, enableMemPattern: false });
  }
  const { Tensor } = model.ort;
  const output = await model.detector.run({
    image: new Tensor('float32', detectorTensorData(data), [1, 3, side, side]),
    im_shape: new Tensor('float32', Float32Array.of(side, side), [1, 2]),
    scale_factor: new Tensor('float32', Float32Array.of(side / height, side / width), [1, 2]),
  }, ['fetch_name_0']);
  return output.fetch_name_0.data;
}

async function crop(bitmap, deadline) {
  // A screenshot containing only prose never needs the recognizer.
  if (!model.decode) {
    await verify(['encoder.onnx', 'decoder.onnx', 'tokenizer.json']);
    model.ort ??= engine.load();
    model.encoder = await model.ort.InferenceSession.create(path.join(dir, 'encoder.onnx'), options);
    model.decoder = await model.ort.InferenceSession.create(path.join(dir, 'decoder.onnx'), options);
    model.decode = tokenDecoder(JSON.parse(await readFile(path.join(dir, 'tokenizer.json'), 'utf8')));
  }
  const pixels = new model.ort.Tensor('float32', cropTensorData(bitmap), [1, 3, cropSide, cropSide]);
  return recognizeCrop(model, pixels, deadline);
}

let busy = false;
process.parentPort.on('message', async ({ data }) => {
  const { id, kind, input, deadline } = data;
  if (busy || !['detect', 'crop'].includes(kind)) {
    process.parentPort.postMessage({ id, error: 'formula-worker-failed' });
    return;
  }
  busy = true;
  try {
    if (!(Date.now() < deadline)) throw new Error('formula-ocr-timeout');
    const result = kind === 'detect' ? await detect(input) : await crop(input, deadline);
    process.parentPort.postMessage({ id, result });
  } catch (error) {
    process.parentPort.postMessage({ id, error: formulaFailure(error).reason });
  } finally {
    busy = false;
  }
});
