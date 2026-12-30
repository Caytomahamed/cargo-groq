import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performAction } from '../agent/dashboard-actions.ts';
import { newShipment } from '../agent/shipments.ts';

test('schedule, bulk notify, pickup choice and payment-free delivery using fake data', async () => {
  const original = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'cargo-arrivals-'));
  const data = join(dir, 'data'); mkdirSync(data);
  const put = (name: string, value: unknown) => writeFileSync(join(data,name+'.json'),JSON.stringify(value));
  const read = (name: string) => JSON.parse(readFileSync(join(data,name+'.json'),'utf8'));
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  put('customers',[{id:'1',name:'Test A',phone:'0001'},{id:'2',name:'Test B',phone:'0002'},{id:'3',name:'Test C',phone:'0003'}]);
  put('drivers',[{id:'D1',name:'Test Driver',phone:'0009',vehicle:'Motorcycle',plate:'TEST',maxKg:10,free:true},
    {id:'D2',name:'Second Driver',phone:'0010',vehicle:'Motorcycle',plate:'TEST2',maxKg:10,free:true}]);
  put('shipments',[
    {id:'S1',customerId:'1',item:'Shoes',kg:2,fee:10,status:'arrived'},
    {id:'S2',customerId:'2',item:'Box',kg:3,fee:12,status:'arrived'},
    {id:'S3',customerId:'3',item:'Bag',kg:1,fee:5,status:'arrived'}]);
  put('locations',[{id:'L1',name:'Office',type:'office',hours:'08:00–17:00'},{id:'L2',name:'Main office',type:'office',address:'Road 1, Hargeisa',hours:'08:00–17:00'}]); put('activity',[]); put('settings',{}); put('memory',{});
  try {
    process.chdir(dir);
    for (const id of ['S1','S2','S3']) await performAction({action:'schedule',id,arrivalDate:date,locationId:'L1',ready:true});
    const sent = await performAction({action:'bulk',ids:['S1','S2','S3']});
    assert.match(sent[0].detail,/3 simulated/);
    await performAction({action:'choice',id:'S1',answer:'pickup'});
    const offer = await performAction({action:'choice',id:'S2',answer:'delivery'});
    let rows = read('shipments');
    assert.equal(rows[0].status,'pickup');
    assert.equal(rows[1].status,'offered');
    assert.equal(rows[1].driver,'D1');
    assert.ok(offer.some((e: any) => e.detail.includes('Wac darawalka oo ku heshiiya qiimaha.')));
    assert.equal(read('drivers').find((x: any) => x.id === 'D1').free,false);

    await assert.rejects(performAction({action:'paid',id:'S2'}),/already paid/);
    await assert.rejects(performAction({action:'confirm_delivery',id:'S2',answer:'yes'}));
    await performAction({action:'driver',id:'S2',answer:'reject',role:'driver',actorId:'D1'});
    rows = read('shipments');
    assert.equal(rows[1].status,'offered'); assert.equal(rows[1].driver,'D2');
    assert.equal(read('drivers').find((x: any) => x.id === 'D1').free,true);
    await performAction({action:'driver_price',id:'S2',role:'driver',actorId:'D2',answer:'7000'});
    const accepted = await performAction({action:'accept_offer',id:'S2',role:'customer',actorId:'2',answer:'accept'});
    assert.ok(accepted.some(e => e.detail.includes('"to":"D2"') && e.detail.includes('7,000 SOS')));
    rows = read('shipments');
    assert.equal(rows[1].status,'delivery_time'); assert.equal(rows[1].deliveryPrice,7000);
    const timed = await performAction({action:'delivery_time',id:'S2',role:'customer',actorId:'2',answer:new Date(Date.now()+86400000).toISOString()});
    rows = read('shipments');
    assert.equal(rows[1].status,'assigned');
    assert.ok(rows[1].officePickupCode);
    assert.ok(timed.some(e => e.detail.includes('"to":"D2"') && e.detail.includes('Main office') && e.detail.includes('7,000 SOS')));
    assert.ok(timed.some(e => e.detail.includes('"to":"2"') && e.detail.includes('Qiimaha: 7,000 SOS')));

    await performAction({action:'choice',id:'S3',answer:'delivery'});
    rows = read('shipments');
    assert.equal(rows[2].status,'offered'); assert.equal(rows[2].driver,'D1');
    const switched = await performAction({action:'switch_pickup',id:'S3'});
    rows = read('shipments');
    assert.equal(rows[2].fulfillment,'pickup'); assert.equal(rows[2].status,'pickup');
    assert.equal(rows[2].driver,undefined);
    assert.equal(read('drivers').find((x: any) => x.id === 'D1').free,true);
    assert.ok(switched.some(e => e.detail.includes('Ready for pickup')));
    const extra = newShipment(rows, { customerId:'1', item:'Second box', kg:2, shipment_fee:8, delivery_fee:3,
      fulfillment:'delivery', arrivalDate:date, locationId:'L1' });
    rows.push(extra); put('shipments',rows);
    await performAction({action:'schedule',id:extra.id,arrivalDate:date,locationId:'L1',ready:true});
    await performAction({action:'approve',id:extra.id});
    await performAction({action:'choice',id:extra.id,answer:'pickup'});
    rows = read('shipments');
    assert.equal(rows[0].status,'pickup');
    // The extra delivery record is already paid, so choosing pickup needs no second office payment.
    assert.equal(rows[3].status,'handover');
    assert.equal(rows[3].fulfillment,'pickup');
    assert.equal(rows[3].shipment_fee_paid,true);
    assert.equal(rows[3].delivery_fee_paid,false);
    assert.equal(rows[3].driver,undefined);
    assert.ok(rows[3].handoverCode);
    assert.ok(rows[3].statusSince); assert.ok(rows[3].history.length >= 3);
    await assert.rejects(performAction({action:'approve',id:'1'}));
  } finally {
    process.chdir(original);
    rmSync(dir,{recursive:true,force:true});
  }
});
