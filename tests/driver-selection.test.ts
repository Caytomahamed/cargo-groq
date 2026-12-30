import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inboxSlots, driverJobsFor } from '../app/inbox-order.ts';
import { performAction } from '../agent/dashboard-actions.ts';

test('driver 2 entering an agreed price keeps driver 2 selected and preserves driver and job order', async () => {
  const cwd = process.cwd(), dir = mkdtempSync(join(tmpdir(),'cargo-driver-view-')), data = join(dir,'data'); mkdirSync(data);
  const put = (name: string, value: unknown) => writeFileSync(join(data,name+'.json'),JSON.stringify(value));
  const read = (name: string) => JSON.parse(readFileSync(join(data,name+'.json'),'utf8'));
  const future = new Date(Date.now()+86400000).toISOString();
  put('drivers',[{id:'D3',name:'A'},{id:'D1',name:'Z'},{id:'D2',name:'M',phone:'0002'}]);
  put('customers',[{id:'C1',name:'Test',phone:'0001'}]);
  put('shipments',[{id:'S2',customerId:'C1',driver:'D2',status:'offered',item:'Box',fulfillment:'delivery',
      shipment_fee:15000,delivery_fee:5000,paid:true,shipment_fee_paid:true,delivery_fee_paid:true,
      deliveryTime:future,deliveryConfirmed:true},
    {id:'S1',customerId:'C1',driver:'D2',status:'assigned',item:'Books'}]);
  put('locations',[]); put('activity',[]);
  try {
    process.chdir(dir);
    const selectedId = 'D2';
    const slots = inboxSlots(read('drivers'),selectedId,'driver');
    const jobs = driverJobsFor(read('shipments'),selectedId).map(s => s.id);
    await performAction({action:'driver_price',id:'S2',role:'driver',actorId:'D2',answer:'5000'});
    assert.equal(read('shipments')[0].status,'offered');
    assert.equal(read('shipments')[0].deliveryPrice,5000);
    assert.equal(selectedId,'D2');
    assert.deepEqual(slots,['D1','D2','D3']);
    assert.deepEqual(inboxSlots(read('drivers'),selectedId,'driver'),slots);
    assert.deepEqual(driverJobsFor(read('shipments'),selectedId).map(s => s.id),jobs);
    assert.deepEqual(jobs,['S1','S2']);
  } finally {
    process.chdir(cwd); rmSync(dir,{recursive:true,force:true});
  }
});
