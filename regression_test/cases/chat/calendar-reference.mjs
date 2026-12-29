import { randomUUID } from "node:crypto";
import { officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Read a colleague's calendar from their profile or the Calendar picker",
  description: "Read just the busy periods for a private appointment. Use both entry points without navigating. Search for an existing event and verify retry, keyboard, focus return and narrow layout.",
};
export const META = {
  id: "ats.chat.calendar-reference",
  module: "chat/references",
  surface: "gui",
  priority: "critical",
  origin: "requirement",
  status: "active",
  statusReason: "Reviewed Run 20261228T120325Z-281d94e4 round 20261228T120557Z-328d72f1, including a narrow profile screenshot, event filtering, retry, focus return and both paths to the same calendar.",
  effects: "isolated-write",
  cost: "normal",
  locks: ["write:calendar"],
  affectedPaths: ["server/src/calendar", "server/src/objects", "frontend/src/features/people",
    "frontend/src/components/office-references", "frontend/src/components/assistant-ui", "frontend/src/features/chat"],
};
export const REQUIREMENTS = { api: { state: "ready" }, database: { state: "migrated" }, fixtures: { state: "ready" } };

export async function run(ctx) {
  const p = ctx.page;
  const {origin, key, marker, api, sql} = officeFixture(ctx);
  const peer = key("collaborator");
  const thread = randomUUID();
  const path = "sem://calendar/users/" + peer;
  const requests = [];
  const button = (name, parent = p) => parent.getByRole("button", {name, exact:true});
  const dialog = p.getByRole("dialog");
  const entry = button("Calendar",p.locator(".person-actions"));
  const composer = p.getByRole("textbox",{name:"Message input",exact:true});
  const chip = composer.locator(".prompt-reference");
  const close = async () => {
    await p.keyboard.press("Escape");
    await dialog.first().waitFor({state:"hidden"});
  };
  await p.routeWebSocket(/^ws:\/\/127\.0\.0\.1:\d+\/api\/chat(?:\?|$)/, ws => {
    const emit = value => ws.send(JSON.stringify(value));
    ws.onMessage(raw => {
      const e = JSON.parse(raw);
      if (e.type === "list") emit({type:"threads",threads:[{id:thread,title:"Availability"}]});
      if (e.type === "read") emit({type:"historyDone",threadId:thread});
    });
    emit({type:"ready",agent:"codex",authenticated:true,pageBridge:true,objectView:true,referenceContext:true,referenceText:true});
  });
  const when = await p.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate()+2);
    return {day:d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone};
  });
  const schedule = async (role,name) => {
    const requestId = randomUUID();
    requests.push(requestId);
    await api("POST","/api/calendar/events", {
      title:marker+" "+name, description: "Private notes", location: "Private room",
      requestId, startDate:when.day,endDate:when.day,timeZone:when.timeZone,
      startTime:"10:30",endTime:"11:30",
    },role,201);
  };
  try {
    await schedule("collaborator","hidden");
    await schedule("owner","visible");
    const url = origin+"/people/"+peer+"#thread="+thread;
    await p.goto(url);
    await entry.waitFor();
    await p.route("**/api/objects/view?*", r=>r.fulfill({status:503,json:{message:"Test failure"}}),{times:1});
    await entry.focus();
    await p.keyboard.press("Enter");
    await button("Retry",dialog).click();
    await dialog.getByText("Busy · 10:30–11:30").waitFor();
    ctx.assert("One week without appointment details",
      [await dialog.locator("dt").count(),(await dialog.innerText()).includes("Private"), (await dialog.innerText()).includes(marker)],
      [7,false,false]);
    await close();
    await p.waitForFunction(()=>document.activeElement?.textContent==="Calendar");
    await button("Close assistant").click();
    await p.setViewportSize({width:390,height:844});
    await entry.click();
    await dialog.getByText("Busy · 10:30–11:30").waitFor();
    ctx.assert("Calendar fits the narrow viewport", await dialog.evaluate(el=>
      el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth),true);
    await ctx.screenshot("Profile availability at narrow width");
    await button("Reference calendar",dialog).click();
    await chip.waitFor();
    await p.setViewportSize({width:1320,height:840});
    await chip.click();
    const exact = async () => {
      const text = dialog.locator('pre[aria-label="Reference text"]');
      if (!await text.isVisible()) await button("Developer details",dialog).click();
      return text.innerText();
    };
    const preview = await exact();
    ctx.assert("Address and times are visible with no event names",
      [preview.startsWith(path+"\n"), preview.includes("10:30–11:30"), preview.includes(marker)], [true,true,false]);
    await close();
    await composer.press("ControlOrMeta+a");
    await composer.press("Backspace");
    await chip.waitFor({state:"detached"});
    await composer.press("@");
    const picker = p.getByRole("dialog",{name:"Reference an object"});
    await button("Calendar",picker).click();
    const search = picker.getByRole("combobox");
    await search.fill(marker);
    await picker.getByRole("option").filter({hasText:marker+" visible"}).waitFor();
    ctx.assert("Calendar still lists permitted events",await picker.getByText(marker+" hidden").count(),0);
    await search.fill(peer);
    const option = picker.getByRole("option").filter({hasText:peer}).first();
    await option.waitFor();
    ctx.assert("People are selectable calendars",(await option.innerText()).includes("Calendar"),true);
    await search.press("ArrowDown");
    await search.press("Enter");
    await chip.click();
    ctx.assert("Both entry points resolve the same calendar",await exact(),preview);
    await close();
    ctx.assert("The profile remained active",new URL(p.url()).pathname,"/people/"+peer);
  } finally {
    if(requests.length) sql("DELETE FROM calendar_events WHERE organizer_id IN ('"+key("owner")+"','"+peer+
      "') AND title LIKE '"+marker+" %'; DELETE FROM calendar_creation_receipts WHERE organizer_id IN ('"+
      key("owner")+"','"+peer+"') AND request_id IN ('"+requests.join("','")+"')");
  }
}
