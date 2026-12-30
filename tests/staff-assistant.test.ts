import test from 'node:test';
import assert from 'node:assert/strict';
import { runStaffTool, type CargoSnapshot } from '../agent/staff-assistant-data.ts';
import { askStaffAssistant } from '../agent/staff-assistant-groq.ts';
import { renderGrounded } from '../agent/staff-assistant-grounding.ts';

const snapshot: CargoSnapshot = {
  customers:[{id:'1',name:'Nasriin',area:'North'}],
  drivers:[{id:'D1',name:'Cayto'},{id:'D2',name:'Other'}],
  locations:[{id:'L1',name:'Main office',address:'Market road'}],
  shipments:[
    {id:'S1',customerId:'1',driver:'D1',locationId:'L1',status:'delivered',kg:10,rating:5,paid:true},
    {id:'S2',customerId:'1',driver:'D1',locationId:'L1',status:'assigned',kg:20,paid:false},
  ],
  activity:[{id:'S2',action:'driver',time:'2026-12-29T12:00:00Z'}],
};

test('staff tools calculate read-only cargo summaries', () => {
  const before = JSON.stringify(snapshot);
  assert.deepEqual((runStaffTool('get_top_drivers',{limit:1},snapshot) as any[])[0],
    {id:'D1',name:'Cayto',avgRating:5,ratedCount:1,totalDelivered:1,activeJobs:1});
  assert.deepEqual(runStaffTool('get_top_customers_by_kg',{},snapshot),
    [{id:'1',name:'Nasriin',totalKg:30,shipmentCount:2}]);
  assert.deepEqual(runStaffTool('get_warehouse_summary',{},snapshot),
    [{locationId:'L1',location:'Main office',total:2,waiting:1,delivered:1,totalKg:30}]);
  const search = runStaffTool('search_shipments',{status:'assigned',query:'market road'},snapshot) as any;
  assert.equal(search.total,1); assert.equal(search.shipments[0].id,'S2');
  const unpaid = runStaffTool('search_shipments',{status:'unpaid'},snapshot) as any;
  assert.equal(unpaid.total,0); // Delivery shipments are already paid.
  const pickupUnpaid = {...snapshot, shipments:[...snapshot.shipments,
    {id:'S3',customerId:'1',locationId:'L1',status:'pickup',kg:5,paid:false,fulfillment:'pickup'}]};
  const unpaidPickup = runStaffTool('search_shipments',{status:'unpaid'},pickupUnpaid) as any;
  assert.equal(unpaidPickup.total,1); assert.equal(unpaidPickup.shipments[0].id,'S3');
  assert.equal(JSON.stringify(snapshot),before);
  assert.throws(() => runStaffTool('paid',{},snapshot));
});

test('Groq loop executes only read-only tools and returns names used', async () => {
  let calls = 0;
  const fake: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model,'openai/gpt-oss-120b'); assert.equal(body.tool_choice,'auto');
    calls++;
    if (calls === 1) return Response.json({choices:[{message:{role:'assistant',content:null,
      tool_calls:[{id:'call1',type:'function',function:{name:'get_top_drivers',arguments:'{"limit":1}'}}]}}]});
    assert.equal(body.messages.at(-1).role,'tool');
    assert.equal(JSON.parse(body.messages.at(-1).content)[0].name,'Cayto');
    return Response.json({choices:[{message:{role:'assistant',content:'Cayto has a 5/5 rating.'}}]});
  };
  const result = await askStaffAssistant('Top driver?',snapshot,{apiKey:'test'},fake);
  assert.match(result.answer,/Cayto/); assert.match(result.answer,/5\.0\/5/);
  assert.deepEqual(result.toolsUsed,['get_top_drivers']);
  assert.equal(calls,2);
});

test('off-topic and ungrounded model answers are refused', async () => {
  let calls = 0;
  const fake: typeof fetch = async () => {
    calls++;
    return Response.json({choices:[{message:{role:'assistant',content:'Invented result: 999'}}]});
  };
  const trivia = await askStaffAssistant('What is the capital of France?',snapshot,{apiKey:'test'},fake);
  assert.equal(calls,0); assert.match(trivia.answer,/only answer/);
  const noTool = await askStaffAssistant('How many shipments?',snapshot,{apiKey:'test'},fake);
  assert.doesNotMatch(noTool.answer,/999/); assert.deepEqual(noTool.toolsUsed,[]);
  const somali = await askStaffAssistant('Waa maxay caasimadda France?',snapshot,{apiKey:'test'},fake);
  assert.match(somali.answer,/Waxaan/);
});

test('overview returns only recorded counts', () => {
  const stats = runStaffTool('get_overview_stats',{},snapshot) as any;
  assert.equal(stats.totalShipments,2); assert.equal(stats.totalKg,30);
  assert.equal(stats.delivered,1); assert.equal(stats.handshakePending,1);
  assert.equal(stats.activityCounts.driver,1);
});

test('missing weights are not reported as zero', () => {
  const data = {...snapshot,shipments:[...snapshot.shipments,{id:'S3',customerId:'1',locationId:'L1',status:'expected'}]};
  const stats = runStaffTool('get_overview_stats',{},data) as any;
  assert.equal(stats.totalKg,null);
  const customers = runStaffTool('get_top_customers_by_kg',{},data) as any[];
  assert.equal(customers[0].totalKg,null);
  assert.match(renderGrounded('get_top_customers_by_kg',customers,'Top customers by kg'),/Not tracked yet/);
  const locations = runStaffTool('get_warehouse_summary',{},data) as any[];
  assert.equal(locations[0].totalKg,null);
});
