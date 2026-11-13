import test from 'node:test';
import assert from 'node:assert/strict';
import { CalibratedClock, estimate } from '../adapters/clock.mjs';
test('four timestamp calibration removes handling time and reports uncertainty',()=>{
 assert.deepEqual(estimate(1000,1110,1140,1080),{offsetMs:85,uncertaintyMs:25});
 assert.equal(estimate(1000,1110,1140,1010),null);
});
test('injected host skew calibrates, expires on wall-clock jump and recovers',async()=>{
 const clock=new CalibratedClock(async()=>({receivedMs:Date.now()+120000,sentMs:Date.now()+120000,reference:'test-server'}));
 assert.equal(clock.quality().quality,'uncalibrated');await clock.calibrate();
 assert.ok(Math.abs(clock.quality().offsetMs-120000)<20);
 const original=Date.now;Date.now=()=>original()+600000;
 try{assert.equal(clock.quality().quality,'uncalibrated');await clock.calibrate();assert.equal(clock.quality().quality,'estimated');assert.ok(Math.abs(clock.quality().offsetMs-120000)<20)}finally{Date.now=original}
 await clock.calibrate();assert.equal(clock.quality().quality,'estimated');
});
