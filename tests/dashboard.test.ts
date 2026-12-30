import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDashboard } from '../dashboard.ts';

test('dashboard stores staff entries and rejects incomplete forms', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cargo-dashboard-'));
  const files = ['customers.json', 'drivers.json', 'shipments.json'];
  for (const file of files) writeFileSync(join(dir, file), '[]');
  const server = createDashboard(dir);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const post = (path: string, body: unknown) => fetch(base + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  try {
    assert.match(await (await fetch(base)).text(), /Cargo dashboard/);
    const customer = await post('/customers', { name: 'Test A', phone: '0001', area: 'North', item: 'Shoes', kg: 2, fee: 16 });
    assert.equal(customer.status, 201);
    assert.deepEqual(await customer.json(), { id: '1' });
    const driver = await post('/drivers', { name: 'Test B', phone: '0002', vehicle: 'Car', plate: 'TEST', maxKg: 50, price: 5 });
    assert.equal(driver.status, 201);
    assert.deepEqual(await driver.json(), { id: 'D1' });
    assert.equal((await post('/customers', { name: 'Incomplete' })).status, 400);
    const shipments = JSON.parse(readFileSync(join(dir, 'shipments.json'), 'utf8'));
    assert.equal(shipments[0].fee, 16);
    assert.equal(shipments[0].status, 'arrived');
    const drivers = JSON.parse(readFileSync(join(dir, 'drivers.json'), 'utf8'));
    assert.equal(drivers[0].free, true);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    for (const file of files) unlinkSync(join(dir, file));
    rmdirSync(dir);
  }
});
