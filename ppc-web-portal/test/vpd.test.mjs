// El rango de VPD que marca el portal es el mismo con que la placa y la nube
// avisan peligro.  npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VPD_ACCEPTABLE } from '../src/lib/vpd.ts';

const repo = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, repo), 'utf8');

test('los límites son los del firmware', () => {
  const source = read('lib/ppc-thm/src/core/VpdCalculator.cpp');
  const low = source.match(/vpd\s*<\s*([\d.]+)f?\s*\)\s*return\s+VpdStage::DangerLow/);
  const high = source.match(/vpd\s*<=\s*([\d.]+)f?\s*\)\s*return\s+VpdStage::MidLateFlower/);
  assert.ok(low && high, 'no encuentro los umbrales en VpdCalculator.cpp');
  assert.equal(VPD_ACCEPTABLE.from, Number(low[1]));
  assert.equal(VPD_ACCEPTABLE.to, Number(high[1]));
});

test('y el de arriba, el de la regla de la nube', () => {
  const high = read('infra/openremote/poc/provision_device.py').match(/^VPD_HIGH\s*=\s*([\d.]+)/m);
  assert.ok(high, 'no encuentro VPD_HIGH en provision_device.py');
  assert.equal(VPD_ACCEPTABLE.to, Number(high[1]));
});
