import assert from 'node:assert/strict';
import test from 'node:test';
import { createReadingProcessor } from '../src/main/reading-service.js';

const common = { settingsSnapshot: { activeBackend: 'on_device' }, withTerms: true };
const sample = 'The bag $R$ holds $k$ tokens.';
const json = translation => JSON.stringify({ translation, terms: [] });

function fixture(replies) {
  const requests = [], previews = [];
  const read = createReadingProcessor(async (...args) => {
    const options = args[9];
    requests.push({ message: JSON.parse(args[4]), task: options.task });
    const next = replies[requests.length - 1];
    assert.ok(next, 'unexpected extra request');
    const raw = json(next);
    options.onText?.(raw.slice(0, -15));
    options.onText?.(raw);
    return raw;
  });
  return { previews, requests, run: (text, options) => read({ ...common, text, ...options,
    onPreview: part => previews.push(part.translation) }) };
}

test('the local reader sends one copy of simple variables and keeps Chinese word order', async () => {
  for (const image of [true, false]) {
    const final = '装有 $k$ 个标记的是袋子 $R$。';
    const { run, requests, previews } = fixture([final]);
    const result = await run(sample, { preserveMath: image });
    assert.equal(result.translation, final);
    assert.deepEqual(requests.map(r => r.message), [{ excerpt: sample }]);
    assert.deepEqual(previews, [final]);
  }
});

test('omitted delimiters can be restored only around letters already present in unambiguous prose', async () => {
  const { run, requests, previews } = fixture(['表格 M 含有 r 行和 c 列。表格 M 用于记录。']);
  const result = await run('Table $M$ has $r$ rows and $c$ columns. Table $M$ is used for logging.');
  assert.equal(result.translation, '表格 $M$ 含有 $r$ 行和 $c$ 列。表格 $M$ 用于记录。');
  assert.equal(requests.length, 1);
  assert.ok(previews.every(p => p === result.translation));
});

test('incomplete or ambiguous symbols cannot enter previews or survive a failed repair', async () => {
  for (const candidate of ['袋子 R 装有标记。', '袋子 R 装有 k 个 k 标记。', '装有 K 个标记的袋子 R。',
    '袋子 $R$ 装有 $m$ 个标记。', '袋子 $R$ 装有 $k$ 个标记和 $y$。', '袋子 $R$ 装有 k 个标记。',
    '选择 `R` 或 `k`。', '袋子 R_2 装有 k 个标记。', '袋子 $R$ 装有 $k$ 个标记。$q',
    '袋子 $R$ 装有 $k$ 个标记，[[SLIPSTREAM_MATH_8]]。', '袋子 R 装有 k + 2 个标记。',
    '袋子 $R$ 装有 $k$ 个标记，$R$。']) {
    const { run, requests, previews } = fixture([candidate, '这次依然少了变量。']);
    await assert.rejects(run(sample), /reading-image-math-mismatch/u, candidate);
    assert.equal(requests.length, 2);
    assert.deepEqual(previews, [], candidate);
  }
});

test('separate statements keep their own variables, with one masked local repair at most', async () => {
  const text = 'The bag is $R$. It holds $k$ tokens.';
  const { run, requests, previews } = fixture(['袋子是 $k$。装有 $R$ 个标记。',
    '袋子为 [[SLIPSTREAM_MATH_0]]。装有 [[SLIPSTREAM_MATH_1]] 个标记。']);
  const result = await run(text);
  assert.equal(result.translation, '袋子为 $R$。装有 $k$ 个标记。');
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].message, { excerpt: 'The bag is [[SLIPSTREAM_MATH_0]]. It holds [[SLIPSTREAM_MATH_1]] tokens.' });
  assert.deepEqual(previews, []);
});

test('reference extraction, remote services, money, code and composite expressions keep the masked route', async () => {
  for (const [text, options] of [[sample, { withReferences: true }], [sample, { settingsSnapshot: { activeBackend: 'custom' }, preserveMath: true }],
    ['A setting $r$ costs $7.', {}], ['Use `run` on $u$.', {}], ['The value is $a_i$.', {}],
    ['The scale is $3$.', {}], ['Write $$A$$ here.', {}], ['Set \\(r\\) first.', {}]]) {
    const read = createReadingProcessor(async (...args) => {
      const message = JSON.parse(args[4]);
      assert.equal(message.excerpt, text);
      assert.match(message.translationExcerpt, /\[\[SLIPSTREAM_MATH_/u, text);
      throw new Error('masked');
    });
    await assert.rejects(read({ ...common, text, ...options }), /^Error: masked$/u);
  }
});

test('a repair cannot move variables into a different statement, even with the token order intact', async () => {
  const text = 'The input $u$ is noisy. The output $v$ is clean.';
  for (const bad of ['没有变量。', '输出 $u$ 有噪声。输入 $v$ 是干净的。', text]) {
    const { run, requests, previews } = fixture([bad, '输入 [[SLIPSTREAM_MATH_0]] 和输出 [[SLIPSTREAM_MATH_1]] 有噪声。其他值是干净的。']);
    await assert.rejects(run(text), /reading-image-math-mismatch/u);
    assert.equal(requests.length, 2);
    assert.deepEqual(previews, []);
  }
});

test('the device reader can still repair role labels and expose an early complete sentence', async () => {
  const text = 'The input $u$ is noisy. The output $v$ is clean.';
  const { run, previews, requests } = fixture(['输出 $u$ 有噪声。输入 $v$ 是干净的。',
    '输入 [[SLIPSTREAM_MATH_0]] 有噪声。输出 [[SLIPSTREAM_MATH_1]] 是干净的。']);
  const final = '输入 $u$ 有噪声。输出 $v$ 是干净的。';
  assert.equal((await run(text)).translation, final);
  assert.equal(requests.length, 2);
  assert.deepEqual(previews, []);
  const seen = [];
  const read = createReadingProcessor(async (...args) => {
    const raw = json(final);
    args[9].onText(raw.slice(0, raw.indexOf('出') + 1));
    args[9].onText(raw);
    return raw;
  });
  await read({ ...common, text, onPreview: p => seen.push(p.translation) });
  assert.deepEqual(seen, ['输入 $u$ 有噪声。', final]);
});
