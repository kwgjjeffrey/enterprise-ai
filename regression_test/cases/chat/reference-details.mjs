import { randomUUID } from "node:crypto";
import { officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Choose optional details for each agent reference",
  description: "Open a chat and a budget in one draft. Check plain text, add timestamps, exercise keyboard, links, error recovery and narrow layout. Verify one fresh batch at send and read the exact captured text without exposing settings in the prompt.",
};
export const META = {
  id: "ats.chat.reference-details",
  module: "chat/references",
  surface: "gui",
  priority: "critical",
  origin: "requirement",
  status: "active",
  statusReason: "Reviewed Run 20261228T113407Z-3b93aa01. Real API projections passed with controlled chat frames, including keyboard changes, error recovery, mobile layout and captured send text.",
  effects: "isolated-write",
  cost: "normal",
  locks: ["write:office-unread"],
  affectedPaths: ["reference-text", "server/src/objects", "frontend/src/features/chat", "frontend/src/components/assistant-ui"],
};
export const REQUIREMENTS = { api: { state: "ready" }, database: { state: "migrated" }, fixtures: { state: "ready" } };

export async function run(ctx) {
  const p = ctx.page;
  const { origin, marker, key, api, cleanRooms, sql } = officeFixture(ctx);
  const title = "Budget " + marker, mutationId = randomUUID(), threadId = randomUUID();
  const reads = [], sent = [];
  p.on("request", r => { if (r.url() === origin + "/api/objects/resolve") reads.push(r.postDataJSON()); });
  await p.routeWebSocket(/^ws:\/\/127\.0\.0\.1:\d+\/api\/chat(?:\?|$)/, ws => {
    const emit = value => ws.send(JSON.stringify(value));
    ws.onMessage(raw => {
      const e = JSON.parse(raw);
      if (e.type === "list") emit({type:"threads", threads:[{id:threadId,title:"Details QA"}]});
      if (e.type === "read") emit({type:"historyDone", threadId});
      if (e.type === "send") {
        sent.push(e);
        emit({type:"thread",id:threadId});
        emit({type:"done",status:"completed"});
      }
    });
    emit({type:"ready",agent:"codex",authenticated:true,pageBridge:true,objectView:true,referenceContext:true,referenceText:true});
  });
  const editor = p.getByRole("textbox",{ name:"Message input", exact:true });
  const draft = editor.locator(".prompt-reference"), chips = p.locator(".prompt-sent-object");
  const dialog = p.locator(".reference-inspector");
  const button = name => p.getByRole("button",{name,exact:true});
  const choice = name => dialog.getByRole("checkbox",{name,exact:true});
  const close = async () => {
    await p.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
  };
  const settled = () => dialog.locator('.reference-body[aria-busy="false"]').waitFor();
  const reading = async () => {
    await settled();
    const text = dialog.locator('pre[aria-label="Reference text"]');
    if (!(await text.isVisible())) await button("Developer details").click();
    return text.innerText();
  };
  try {
    const {id} = await api("POST","/api/messages",{name:marker+" Planning",clientId:randomUUID(),kind:"group",memberIds:[key("collaborator")]});
    for (const body of ["First message", "Meet at 13:45"]) {
      await api("POST","/api/messages/"+id+"/send",{clientId:randomUUID(),identity:"self",body});
    }
    await api("POST","/api/sheets",{title,mutationId,tabs:[{name:"Week",cells:[{address:"A1",input:"7"},{address:"A2",input:"=A1*2"}]}]});
    await p.goto(origin+"/messages/"+id+"#thread="+threadId);
    await editor.waitFor();
    await button("Reference current chat").click();
    await draft.click();
    const plain = await reading();
    ctx.assert("Default omits metadata and preserves user text",
      [plain.includes(" UTC"),plain.includes("Meet at 13:45"),plain.includes("/members"),plain.includes("revision  ")],[false,true,false,false]);
    await choice("Timestamps").focus();
    await p.keyboard.press("Space");
    const timed = await reading();
    ctx.assert("Two messages, only timestamps requested",[(timed.match(/ UTC  /g) ?? []).length,timed.includes("/members")],[2,false]);
    await choice("Link addresses").click();
    const linked = await reading();
    ctx.assert("Connections are independent", [linked.includes("/members"), linked.includes(" UTC  ")],[true,true]);
    await choice("Timestamps").click();
    const linksOnly = await reading();
    ctx.assert("Clearing time keeps links",[linksOnly.includes("/members"),linksOnly.includes(" UTC  ")],[true,false]);
    await choice("Link addresses").click();
    ctx.assert("Toggle back to original",await reading(),plain);
    await p.route("**/api/objects/resolve", r=>r.fulfill({status:503,json:{message:"Test failure"}}),{times:1});
    await choice("IDs & versions").click();
    await dialog.getByRole("alert").waitFor();
    ctx.assert("Failed preview offers a reset",await button("Use default").isVisible(),true);
    await button("Retry").click();
    ctx.assert("Retry preserves selection",(await reading()).includes("revision  "),true);
    await choice("IDs & versions").click();
    await settled();
    await choice("Timestamps").click();
    await settled();
    await close();
    await p.waitForFunction(()=>document.activeElement?.classList.contains("structured-prompt-editor"));
    await editor.press("End");
    await p.keyboard.press("@");
    const picker = p.getByRole("dialog",{name:"Reference an object"});
    await picker.getByRole("combobox").fill(title);
    await picker.getByRole("option").filter({hasText:title}).first().click();
    await draft.nth(1).waitFor();
    await p.keyboard.insertText(" Check both.");
    await draft.nth(1).click();
    const values = await reading();
    ctx.assert("Default workbook contains values only",[values.includes("14"),values.includes("=A1*2"),values.includes(" UTC")],[true,false,false]);
    await p.setViewportSize({width:390,height:790});
    await choice("Original values & formulas").click();
    const formula = await reading();
    ctx.assert("Opt-in formula alongside calculated display",formula.includes("14 (=A1*2)"),true);
    ctx.assert("Narrow choices fit",await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth),true);
    await ctx.screenshot("Optional formulas at narrow width");
    await close();
    await p.setViewportSize({width:1320,height:840});
    await draft.first().click();
    ctx.assert("The first chip retained its own choice",await reading(),timed);
    await close();
    const count = reads.length;
    await editor.press("Enter");
    await chips.nth(1).waitFor();
    ctx.assert("One read at send with independent options", [reads.length-count, reads.at(-1).references.map(r=>r.include)], [1,["time","inputs"]]);
    ctx.assert("Exact per-chip text",sent[0].references.map(r=>r.text),[timed, formula]);
    ctx.assert("No instructions, times or formulas added to the user query",/ UTC|=A1|include|## Referenced/.test(sent[0].text),false);
    await chips.first().click();
    ctx.assert("Read-only sent text", [await reading(), await dialog.getByRole("checkbox").count(),reads.length-count],[timed,0,1]);
    await close();
  } finally {
    cleanRooms();
    sql("DELETE FROM sheet_workbooks WHERE owner_id='"+key("owner")+"' AND created_by_mutation='"+mutationId+"'");
  }
}
