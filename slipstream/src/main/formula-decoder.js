'use strict';

// Decode the published ByteLevel tokenizer without importing a language-model
// framework. IDs 0–3 are its special tokens; regular tokens include UTF-8 bytes.
function tokenDecoder(json) {
  const bytes = [...Array(94)].map((_, i) => i + 33)
    .concat([...Array(12)].map((_, i) => i + 161), [...Array(82)].map((_, i) => i + 174));
  const chars = [...bytes];
  for (let i = 0, extra = 0; i < 256; i++) if (!bytes.includes(i)) { bytes.push(i); chars.push(256 + extra++); }
  const byteOf = new Map(chars.map((code, i) => [String.fromCodePoint(code), bytes[i]]));
  const tokens = Object.fromEntries(Object.entries(json.model.vocab).map(([text, id]) => [id, text]));
  return (ids) => Buffer.from([...ids.filter((id) => id > 3).map((id) => tokens[id]).join('')]
    .map((char) => byteOf.get(char))).toString('utf8').trim();
}

async function recognizeCrop(model, pixels, deadline) {
  if (Date.now() >= deadline) throw new Error('formula-ocr-timeout');
  const encoded = await model.encoder.run({ pixel_values: pixels });
  const ids = [1];
  let confidence = 1;
  for (let step = 0; step < 384; step++) {
    if (Date.now() >= deadline) throw new Error('formula-ocr-timeout');
    const output = await model.decoder.run({
      input_ids: new model.ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      encoder_hidden_states: encoded.last_hidden_state,
    });
    const logits = output.logits.data, vocab = output.logits.dims[2], offset = logits.length - vocab;
    let best = 0;
    for (let i = 1; i < vocab; i++) if (logits[offset + i] > logits[offset + best]) best = i;
    let sum = 0;
    for (let i = 0; i < vocab; i++) sum += Math.exp(logits[offset + i] - logits[offset + best]);
    confidence = Math.min(confidence, 1 / sum);
    ids.push(best);
    if (best === 2) break;
  }
  if (ids.at(-1) !== 2) throw new Error('formula-token-limit');
  const latex = model.decode(ids);
  if (!latex || latex.includes('�')) throw new Error('formula-invalid-latex');
  return { latex, confidence };
}

module.exports = { tokenDecoder, recognizeCrop };
