import test from 'node:test';
import assert from 'node:assert/strict';
import { describeReadingService } from '../src/renderer/utils/processingPrivacy.mjs';

test('the service summary distinguishes a local model, a proxy, a hosted service and online translation', () => {
  const label = s => describeReadingService(s, { ready: true });
  assert.match(label({ activeBackend: 'on_device' }), /Qwen.*这台 Mac/);
  assert.match(label({ activeBackend: 'ollama', ollamaBaseUrl: 'http://localhost:11434' }), /Ollama.*本机/);
  assert.match(label({ activeBackend: 'deepseek' }), /DeepSeek.*在线/);
  assert.match(label({ activeBackend: 'free_translate' }), /Google.*MyMemory/);
  const custom = address => label({ activeBackend: 'custom', customEndpointUrl: address });
  assert.match(custom('http://127.0.0.1:8000/v1'), /可能联网或计费/);
  assert.match(custom('https://reader.example.org/v1'), /在线/);
  assert.match(custom(''), /核对/);
  assert.doesNotMatch(custom('https://reader.example.org/v1'), /example/);
});

test('editing and save errors do not label a requested destination as active', () => {
  const settings = { activeBackend: 'on_device' };
  const describe = state => describeReadingService(settings, { ready: true, ...state });
  assert.match(describe({ saving: true, edited: true }), /正在保存/);
  assert.match(describe({ failed: true }), /尚未保存/);
  assert.match(describe({ edited: true }), /尚未保存/);
  assert.match(describe({ ready: false }), /配置/);
  for (const change of [{ edited: true }, { failed: true }, { saving: true }, { ready: false }]) {
    assert.doesNotMatch(describe(change), /仅在|Qwen/);
  }
});
