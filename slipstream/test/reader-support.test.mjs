import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSupportDiagnostics } from '../src/main/support-diagnostics.js';
import endpoint from '../src/shared/endpoint-location.cjs';
import constants from '../src/shared/constants.cjs';

const { LLM_BACKENDS, MODEL_IDS } = constants;

test('status and the copyable diagnostic preview keep the chosen reader and its processing location', () => {
  for (const activeBackend of Object.values(LLM_BACKENDS)) {
    const settings = { setupMode: activeBackend === 'free_translate' ? 'translation-only' : 'full',
      activeBackend, activeModel: MODEL_IDS[activeBackend]?.[0] };
    const { analysis, summaryText } = createSupportDiagnostics({ settings });
    assert.equal(analysis.backend, activeBackend);
    assert.equal(analysis.processingLocation, endpoint.processingLocationForSettings(settings));
    assert.ok(summaryText.includes(analysis.label));
    if (activeBackend === 'on_device') {
      assert.equal(analysis.processingLocation, 'local');
      assert.ok(analysis.label.includes('本机'));
      assert.ok(analysis.label.includes(settings.activeModel));
      assert.doesNotMatch(summaryText, /Google|MyMemory/);
    }
  }
});
