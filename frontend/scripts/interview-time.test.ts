import assert from "node:assert/strict";
import { test } from "node:test";
import { instant, wallTime } from "../src/features/activity/interview-time";
test("schedule converts the chosen zone independently of browser zone",()=>{
  const value=instant("2026-11-13","10:00","Asia/Shanghai");
  assert.equal(new Date(value).toISOString(),"2026-11-13T02:00:00.000Z");
  assert.deepEqual(wallTime(value,"Asia/Shanghai"),{date:"2026-11-13",time:"10:00"});
});
test("summer and winter offsets follow the selected zone",()=>{
  assert.equal(new Date(instant("2026-07-01","10:00","America/New_York")).toISOString(),"2026-07-01T14:00:00.000Z");
  assert.equal(new Date(instant("2026-12-01","10:00","America/New_York")).toISOString(),"2026-12-01T15:00:00.000Z");
  assert.throws(()=>instant("2026-03-08","02:30","America/New_York"),/does not exist/);
});
