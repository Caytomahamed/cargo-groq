import test from 'node:test';
import assert from 'node:assert/strict';
import { driverStats } from '../agent/driver-stats.ts';

test('driver totals count trips and valid ratings, including combined shipments', () => {
  const shipments = [
    {id:'S1',driver:'D1',status:'delivered',deliveryId:'G1',combinedShipmentIds:['S1','S2'],rating:5},
    {id:'S2',combinedOwner:'S1',deliveryId:'G1',status:'delivered'},
    {id:'S3',driver:'D1',status:'delivered',rating:3},
    {id:'S4',driver:'D1',status:'delivered'},
    {id:'S5',driver:'D1',status:'cancelled',rating:1},
    {id:'S6',driver:'D2',status:'delivered',rating:1},
  ];
  assert.deepEqual(driverStats('D1',shipments),{deliveries:3,shipments:4,ratingCount:2,average:4});
  assert.deepEqual(driverStats('D3',shipments),{deliveries:0,shipments:0,ratingCount:0,average:null});
});
