import { randomUUID } from "node:crypto";
import { officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Inspect what was supplied with a reference before sending and in saved history",
  description: "Create a long conversation and a workbook in an isolated account. Inspect actual API previews, retry a temporary failure and send both together. Replay controlled native, missing and inline records after a real edit. Verify exact historical content, source, focus return and no extra reads or navigation, including at mobile width.",
};
export const META = {
  "id": "ats.chat.reference-inspector",
  "module": "chat/references",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "cost": "normal",
  "locks": [
    "write:office-unread"
  ],
  "affectedPaths": [
    "frontend/src/features/chat",
    "frontend/src/components/assistant-ui",
    "skill/recruitment-superpower/local-runtime/src/reference_history.rs"
  ],
  "statusReason": "Reviewed Run 20261227T081303Z-9519cddb round 20261227T081757Z-0a153721. All 13 assertions passed after restoring the composer caret. Validated real API previews and a scoped workbook edit, intentional 503 retry, narrow screenshot, and native, missing and legacy replay with controlled frames."
};
export const REQUIREMENTS = { api: { state: "ready" }, database: { state: "migrated" }, fixtures: { state: "ready" } };

export async function run(ctx) {
  const p = ctx.page;
  const { origin, marker, key, api, cleanRooms, sql } = officeFixture(ctx);
  const title = "Team budget " + marker, mutationId = randomUUID(), threadId = randomUUID();
  const sent = [], reads = [], lookups = [];
  p.on("request", r => { if (r.url() === origin + "/api/objects/resolve") reads.push(r.postDataJSON()); });
  await p.routeWebSocket(/^ws:\/\/127\.0\.0\.1:\d+\/api\/chat(?:\?|$)/, ws => {
    const emit = value => ws.send(JSON.stringify(value));
    ws.onMessage(raw => {
      const event = JSON.parse(raw);
      if (event.type === "list") emit({type:"threads", threads:[{id:threadId,title:"Preview QA"}]});
      if (event.type === "send") {
        sent.push(event);
        emit({type:"thread",id:threadId});
        emit({type:"done",status:"completed"});
      }
      if (event.type === "read") {
        const original = sent[0];
        if (original) {
          const history = (id, part, referenceHistory = false) => emit({
            type:"historyItem",threadId,message:{id,role:"user",content:[part],referenceHistory},
          });
          const { text, textElements, references } = original;
          history("saved", {type:"text",text,textElements}, true);
          history("missing", {type:"text",text,textElements});
          const inline = "## Referenced Enterprise AI object:\n" + JSON.stringify(references[1])
            + "\n\n## My request:\n[" + title + "](" + references[1].path + ") Inline";
          history("old",{type:"text",text:inline});
        }
        emit({type:"historyDone",threadId});
      }
      if (event.type === "reference.read") {
        lookups.push([event.threadId,event.messageId]);
        emit({type:"reference.data",requestId:event.requestId,snapshot:{references:sent[0].references,page:"recruitment/messages/conversation"}});
      }
    });
    emit({type:"ready",agent:"codex",authenticated:true,pageBridge:true,objectView:true,referenceContext:true});
  });
  const editor = p.getByRole("textbox",{name:"Message input",exact:true});
  const draft = editor.locator(".prompt-reference"), chips = p.locator(".prompt-sent-object");
  const dialog = p.locator(".reference-inspector");
  const button = name => p.getByRole("button",{name,exact:true});
  const close = async () => { await p.keyboard.press("Escape"); await dialog.waitFor({state:"hidden"}); };
  const data = async () => {
    await button("Developer details").click();
    return JSON.parse(await dialog.locator("pre").textContent());
  };
  try {
    const {id} = await api("POST","/api/messages",{name:marker+" Planning",clientId:randomUUID(),kind:"group",memberIds:[key("collaborator")]});
    for (let i=1;i<=8;i++) await api("POST","/api/messages/"+id+"/send",{
      clientId:randomUUID(),identity:"self",body:i===8?"界".repeat(200)+"outside preview":"Test row "+i,
    });
    const sheet = await api("POST","/api/sheets",{
      title,mutationId,tabs:[{name:"Budget",cells:Array.from({length:130},(_,i)=>({
        address:"A"+(i+1), input:i===0?"7":i===1?"=A1*2":String(i+1),
      }))}],
    });
    await p.goto(origin+"/messages/"+id+"#thread="+threadId);
    await editor.waitFor();
    await button("Reference current chat").click();
    await draft.click();
    await dialog.getByText("2 members · 5 recent messages").waitFor();
    const body = await dialog.innerText();
    ctx.assert("Recent messages, no older or truncated text", [body.includes("Test row 4"),body.includes("Test row 3"),body.includes("outside preview")],[true,false,false]);
    ctx.assert("Distinct follow-up reads",["Member list","Earlier messages","Full message text"].every(s=>body.includes(s)),true);
    await close();
    await editor.press("End");
    await p.keyboard.press("@");
    const picker = p.getByRole("dialog",{name:"Reference an object"});
    const field = picker.getByRole("combobox");
    await field.fill(title);
    await picker.getByRole("option").filter({hasText:title}).first().click();
    await draft.nth(1).waitFor();
    await p.keyboard.insertText(" Check both.");
    await p.route("**/api/objects/resolve", r=>r.fulfill({status:503,json:{message:"Preview failed"}}),{times:1});
    await draft.nth(1).click();
    await dialog.getByRole("alert").waitFor();
    await button("Retry").click();
    await dialog.getByText("100 of 130 cells · Partial data").waitFor();
    await button("Show inputs & formulas").click();
    await dialog.getByText("=A1*2",{exact:true}).waitFor();
    await button("Show values").click();
    const preview = await data();
    await close();
    ctx.assert("Preview never sends or consumes draft",[sent.length,await draft.count(),preview.cells.length,Boolean(preview.next)],[0,2,100,true]);
    await editor.press("Enter");
    await chips.nth(1).waitFor();
    ctx.assert("Send checks both references once", [sent.length,reads.at(-1).references.length,sent[0].text.includes("## Referenced")],[1,2,false]);
    const n = reads.length;
    await chips.nth(1).click();
    ctx.assert("Live payload",await data(),sent[0].references[1]);
    await dialog.getByText("enterprise.reference.01",{exact:true}).waitFor();
    await close();
    await api("POST","/api/sheets/"+sheet.id+"/changes",{
      tabId:preview.tabs[0].id,mutationId:randomUUID(),expectedRevision:sheet.revision,cells:[{address:"A1",input:"99"}],
    });
    await p.reload();
    await chips.nth(4).waitFor();
    ctx.assert("No eager history lookup",lookups.length,0);
    await chips.first().focus();
    await chips.first().press("Enter");
    ctx.assert("First slot belongs to the chat",await data(),sent[0].references[0]);
    await close();
    await p.waitForFunction(()=>document.activeElement===document.querySelector(".prompt-sent-object"));
    await p.setViewportSize({width:390,height:790});
    await chips.nth(1).click();
    await dialog.getByText("100 of 130 cells · Partial data").waitFor();
    ctx.assert("Narrow transcript dialog fits",await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.getBoundingClientRect().right<=innerWidth),true);
    await ctx.screenshot("Historical workbook and explicit partial scope at 390 px");
    ctx.assert("Reopening uses the old revision",await data(),preview);
    await close();
    await chips.nth(3).click();
    await dialog.getByText(/original contents are unavailable/).waitFor();
    ctx.assert("Missing original never becomes a live preview",await dialog.locator("table").count(),0);
    await close();
    await chips.nth(4).click();
    ctx.assert("Inline content remains inspectable",await data(),preview);
    await dialog.getByText("Reference · Inline in user input").waitFor();
    await close();
    ctx.assert("Only one native lookup across chips",lookups,[[threadId,"saved"]]);
    ctx.assert("History never rereads the API or changes route",[reads.length,sent.length,new URL(p.url()).pathname],[n,1,"/messages/"+id]);
  } finally {
    cleanRooms();
    sql("DELETE FROM sheet_workbooks WHERE owner_id='"+key("owner")+"' AND created_by_mutation='"+mutationId+"'");
  }
}
