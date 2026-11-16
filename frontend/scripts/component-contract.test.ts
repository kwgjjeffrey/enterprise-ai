import assert from "node:assert/strict";
import { test } from "node:test";
import { omniNode, normalizeOmniValue } from "../src/lib/pages/omni-fields";
import { assertValue } from "../src/lib/pages/contract";
import { activityForms } from "../src/features/activity/schema";
import { talentFields } from "../src/features/talent/resume.schema";
test("interview date and time use Omni temporal protocols, not native input hints",()=>{
  const fields=activityForms.interview_arrangement.fields;
  assert.equal(omniNode(fields.date).widget,"date");
  assert.equal(omniNode(fields.startTime).widget,"time");
  assert.match(omniNode(fields.startTime).format!.join(" "),/HH:mm/);
  for(const value of ["00:00","10:30","23:59"])assertValue(fields.startTime,value);
  for(const value of ["24:00","10:90","2:30 PM","9:00"])assert.throws(()=>assertValue(fields.startTime,value));
});
test("semantic host conversion preserves zero, nullable scores and Present",()=>{
  const year=talentFields.resume.properties!.education.items!.properties!.graduationYear;
  assert.equal(normalizeOmniValue(year,""),0);
  assert.equal(normalizeOmniValue(year,"0"),0);
  const score=activityForms.test.fields.score;
  assert.equal(normalizeOmniValue(score,""),null);
  assert.equal(normalizeOmniValue(score,"86"),86);
  const end=talentFields.resume.properties!.experience.items!.properties!.end;
  assert.equal(normalizeOmniValue(end,null),null);
  assert.equal(normalizeOmniValue(end,"2022-11"),"2022-11");
  assert.equal(omniNode(end).widget,"month");
});
test("real option values and labels reach the Omni selector unchanged",()=>{
  const field=activityForms.interview_arrangement.fields.interviewer;
  const node=omniNode(field,[{value:"account-id",label:"Name · account@example.test"}]);
  assert.deepEqual(node.enum,["account-id"]);
  assert.equal(node.labels?.["account-id"],"Name · account@example.test");
  assert.equal(omniNode(talentFields.tags).widget,"tags");
});
