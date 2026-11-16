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

test("person controls preserve account IDs across references, defaults and clearing",async()=>{
  const {peopleField,personField,savePeopleToJob}=await import("../src/lib/pages/people");
  const {personPresentation}=await import("../src/lib/pages/omni-fields");
  const people=peopleField("Evaluators"),person=personField("Owner");
  assert.equal(omniNode(people).widget,"person");
  assert.equal(omniNode(people).type,"array");
  assert.equal(omniNode(person).type,"object");
  assert.deepEqual(normalizeOmniValue(people,[{value:"account-id",label:"Display name"}]),["account-id"]);
  assert.equal(normalizeOmniValue(person,{value:"account-id",label:"Display name"}),"account-id");
  assert.equal(normalizeOmniValue(person,null),null);
  assert.deepEqual(personPresentation(people,["account-id"],[{value:"account-id",label:"Display name · user@example.test"}]),[{value:"account-id",label:"Display name"}]);
  assert.equal(savePeopleToJob("assigneeIds").ui?.attachTo,"assigneeIds");
});
test("registered people adapter searches names/emails and resolves only requested identities",async()=>{
  const {personOptions}=await import("../src/components/omni/people-source");
  const people=[{id:"first",displayName:"First Reviewer",email:"first@example.test"},{id:"second",displayName:"Second Reviewer",email:"second@example.test"}];
  assert.deepEqual(personOptions(people,{q:"SECOND@"}).map(p=>p.value),["second"]);
  assert.deepEqual(personOptions(people,{q:" FIRST REVIEWER "}).map(p=>p.value),["first"]);
  assert.deepEqual(personOptions(people,{q:"no match"}),[]);
  assert.deepEqual(personOptions(people,{usernames:"second,missing"}).map(p=>p.label),["Second Reviewer"]);
});
test("GUI people IDs and Save to job remain the same Agent accept/provide values",async()=>{
  const {surface}=await import("../src/features/talent/pages/detail/actions/assign_evaluator.schema");
  const {accept,defaults,provide}=await import("../src/lib/pages/contract");
  const ids=["11111111-1111-4111-8111-111111111111","22222222-2222-4222-8222-222222222222"];
  const values=accept(surface,defaults(surface),{assigneeIds:ids,saveToJob:true});
  const observed=provide(surface,{values,pending:false,error:"",options:{}}) as {values:{assigneeIds:string[];saveToJob:boolean}};
  assert.deepEqual(observed.values.assigneeIds,ids);
  assert.equal(observed.values.saveToJob,true);
  assert.deepEqual(accept(surface,values,{assigneeIds:[],saveToJob:false}).assigneeIds,[]);
});
