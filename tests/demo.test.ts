import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seedFlow } from '../agent/demo-data.ts';

test('reset restores flow demo records and preserves other records', () => {
  const cwd = process.cwd(), dir = mkdtempSync(join(tmpdir(),'cargo-demo-')), data = join(dir,'data'); mkdirSync(data);
  const names = ['locations','customers','drivers','shipments','activity'];
  const put = (name: string, value: unknown) => writeFileSync(join(data,name+'.json'),JSON.stringify(value));
  const read = (name: string) => JSON.parse(readFileSync(join(data,name+'.json'),'utf8'));
  put('locations',[{id:'L1',name:'Main office'},{id:'L2',name:'Central warehouse'}]);
  put('customers',[{id:'real',name:'Existing'}]); put('drivers',[{id:'D3',name:'maxamed',phone:'252636717613'}]);
  put('shipments',[{id:'existing',customerId:'real'},{id:'TEST-S1',customerId:'test',item:'Box',kg:2,fee:5,status:'delivered',handoverCode:'1234'}]);
  put('activity',[{id:'TEST-S1',action:'deliver'}]);
  try {
    process.chdir(dir); seedFlow();
    const rows = read('shipments'); rows.find((s: any) => s.id === 'S1').status = 'delivered'; put('shipments',rows);
    seedFlow(true);
    assert.equal(read('shipments').find((s: any) => s.id === 'S1').status,'expected');
    assert.ok(read('shipments').some((s: any) => s.id === 'existing'));
    assert.ok(read('customers').some((c: any) => c.id === 'real'));
    assert.ok(!read('shipments').some((s: any) => s.id === 'TEST-S1'));
    assert.ok(!read('activity').some((a: any) => a.id === 'TEST-S1'));
    const demo = read('shipments').filter((s: any) => s.demo === true);
    assert.equal(demo.length,5);
    assert.equal(new Set(demo.map((s: any) => s.id)).size,5);
    assert.equal(read('customers').filter((c: any) => c.demo).length,1);
    const demoDrivers = read('drivers').filter((d: any) => d.demo);
    assert.equal(demoDrivers.length,2);
    assert.ok(demoDrivers.some((d: any) => d.vehicle === 'Car' && d.maxKg === 500));
    assert.ok(demoDrivers.some((d: any) => d.vehicle === 'Motorcycle' && d.maxKg === 10));
    assert.ok(demo.every((s: any) => s.paid === true && s.shipment_fee_paid === true && s.delivery_fee_paid === true));
    assert.equal(read('drivers').find((d: any) => d.id === 'D3').phone,'252636717613');
    assert.equal(read('drivers').find((d: any) => d.id === 'D3').name,'Cayto');
    assert.equal(read('customers').find((c: any) => c.id === '1').name,'Nasriin');
    assert.equal(read('customers').find((c: any) => c.id === '1').phone,'252633148389');
    for (const c of read('customers').filter((c: any) => c.demo))
      assert.equal(demo.filter((s: any) => s.customerId === c.id).length,5);
  } finally {
    process.chdir(cwd); for (const name of names) unlinkSync(join(data,name+'.json')); rmdirSync(data); rmdirSync(dir);
  }
});
