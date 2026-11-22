export const USECASE = {
  name: 'Switch native Agent providers without mixing conversations',
  description: 'Use the signed-in real API and installed daemon. Exercise provider selection, keyboard/Escape/focus, narrow width, MyFlicker offline/history state and a real WorkBuddy hello, history reload and provider reconnect without login. No fabricated runtime frames or business writes.',
};
export const META = {
  id: 'ats.chat.harness-switching', module: 'chat/providers', surface: 'gui', priority: 'critical',
  origin: 'requirement', status: 'trial', effects: 'isolated-write', cost: 'slow', locks: ['write:chat-fixture'],
  affectedPaths: ['frontend/src/features/chat', 'skill/recruitment-superpower/local-runtime/src/chat.rs', 'skill/recruitment-superpower/local-runtime/src/harness'],
};
export const REQUIREMENTS = {};
export async function run(ctx) {
  const p = ctx.page, events = [];
  p.on('websocket', ws => {
    if (ws.url().includes('/api/chat')) ws.on('framereceived', event => {
      try { events.push({ agent: new URL(ws.url()).searchParams.get('agent') || 'codex', ...JSON.parse(String(event.payload)) }); } catch {}
    });
  });
  await p.goto((ctx.parameters?.apiOrigin || 'https://recruitment.zhiyuanwangluo.online') + '/talent');
  await p.getByRole('button', { name: 'Assistant', exact: true }).click();
  const selector = p.getByRole('combobox', { name: 'Agent', exact: true });
  const editor = p.getByRole('textbox', { name: 'Message input', exact: true });
  await editor.waitFor();
  await selector.click();
  await p.getByRole('option', { name: 'MyFlicker', exact: true }).waitFor();
  await p.keyboard.press('Escape');
  ctx.assert('Escape returns provider selector focus', await selector.evaluate(el => el === document.activeElement), true);
  await selector.click();
  await p.getByRole('option', { name: 'Codex', exact: true }).waitFor();
  await p.keyboard.press('Home'); await p.keyboard.press('ArrowDown');
  await p.waitForFunction(() => document.activeElement?.textContent === 'MyFlicker');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => location.hash.includes('agent=myflicker'));
  await p.getByText('Checking for the local daemon…', { exact: true }).waitFor({ state: 'hidden', timeout: 60000 });
  ctx.assert('MyFlicker replaces Codex identity in the URL', await selector.textContent(), 'MyFlicker');
  ctx.assert('Switching clears the old native session', new URL(p.url()).hash.includes('thread='), false);
  const mf = events.findLast(e => e.agent === 'myflicker' && e.type === 'ready');
  ctx.assert('MyFlicker native readiness was received', Boolean(mf), true);
  if (mf?.authenticated && !mf.canSend) {
    ctx.assert('Offline native runtime does not render a composer', await editor.count(), 0);
    await p.getByText(/MyFlicker runtime is offline/).waitFor();
    const historyTrigger = p.getByRole('button', { name: /^Conversations:/ });
    await historyTrigger.focus(); await p.keyboard.press('Enter');
    const nativeThreads = events.findLast(e => e.agent === 'myflicker' && e.type === 'threads')?.threads;
    ctx.assert('Offline MyFlicker still returns its native conversation list', Array.isArray(nativeThreads), true);
    if (!nativeThreads.length) await p.getByText('No conversations yet.', { exact: true }).waitFor();
    else ctx.assert('Native MyFlicker history remains selectable', await p.getByRole('button', { name: new RegExp(nativeThreads[0].title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).count() > 0, true);
    await p.keyboard.press('Escape');
  } else if (mf?.authenticated && mf.canSend) {
    await editor.fill('Protocol smoke test. Reply exactly ATS_MYFLICKER_CONNECTED. Do not call any tools or change any data.');
    await p.getByRole('button', { name: 'Send message', exact: true }).click();
    await p.getByRole('button', { name: 'Stop generating', exact: true }).waitFor({ state: 'hidden', timeout: 180000 });
    await p.locator('[data-slot="aui_assistant-message-content"]').filter({ hasText: 'ATS_MYFLICKER_CONNECTED' }).waitFor();
    ctx.assert('MyFlicker produces a real native model response', events.some(e => e.agent === 'myflicker' && e.type === 'done' && e.status === 'completed'), true);
  }
  await p.reload();
  await selector.waitFor();
  await p.getByText('Checking for the local daemon…', { exact: true }).waitFor({ state: 'hidden', timeout: 60000 });
  ctx.assert('Reload preserves the native provider selection', await selector.textContent(), 'MyFlicker');
  if (mf?.authenticated && mf.canSend) {
    await p.locator('[data-slot="aui_assistant-message-content"]').filter({ hasText: 'ATS_MYFLICKER_CONNECTED' }).waitFor({ timeout: 60000 });
    ctx.assert('MyFlicker restores history from its native session after reload', events.some(e => e.agent === 'myflicker' && e.type === 'historyDone'), true);
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await selector.click();
  const popup = p.getByRole('listbox'); await popup.waitFor();
  ctx.assert('Provider dropdown fits the narrow viewport', await popup.evaluate(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1; }), true);
  await p.getByRole('option', { name: 'WorkBuddy', exact: true }).click();
  await p.getByText('Checking for the local daemon…', { exact: true }).waitFor({ state: 'hidden', timeout: 60000 });
  const wb = events.findLast(e => e.agent === 'workbuddy' && e.type === 'ready');
  ctx.assert('WorkBuddy native account status was received', Boolean(wb), true);
  ctx.assert('WorkBuddy URL is isolated from the previous provider', new URL(p.url()).hash.includes('agent=workbuddy'), true);
  ctx.assert('WorkBuddy reuses desktop sign-in', wb?.authenticated, true);
  // Native ACP has no idle heartbeat. Cover the former 30-second socket
  // timeout before sending, as a person composing a message would.
  await p.waitForTimeout(40000);
  await editor.fill('hello');
  const sent = events.length;
  await p.getByRole('button', { name: 'Send message', exact: true }).click();
  await p.waitForFunction(() => location.hash.includes('thread='));
  await p.getByRole('button', { name: 'Stop generating', exact: true }).waitFor({ state: 'hidden', timeout: 180000 });
  const answer = p.locator('[data-slot="aui_assistant-message-content"]');
  await answer.first().waitFor({ timeout: 180000 });
  const reply = await answer.allTextContents();
  ctx.assert('WorkBuddy completed a real hello reply', events.slice(sent).some(e => e.agent === 'workbuddy' && e.type === 'done' && e.status === 'completed'), true);
  ctx.assert('WorkBuddy reply has visible text', reply.join('').trim().length > 0, true);
  const threadHash = new URL(p.url()).hash;
  await p.reload();
  await answer.first().waitFor({ timeout: 60000 });
  ctx.assert('Reload restores WorkBuddy native answer', await answer.allTextContents(), reply);
  ctx.assert('Reload preserves WorkBuddy conversation ID', new URL(p.url()).hash, threadHash);
  await ctx.screenshot('Native provider selection and account state');
  await selector.click(); await p.getByRole('option', { name: 'Codex', exact: true }).click();
  await editor.waitFor();
  ctx.assert('Returning to Codex clears the other provider URL', new URL(p.url()).hash, '');
  ctx.assert('Codex composer is available after provider teardown', await editor.isVisible(), true);
  await selector.click(); await p.getByRole('option', { name: 'WorkBuddy', exact: true }).click();
  await editor.waitFor({ timeout: 60000 });
  ctx.assert('Switching back to WorkBuddy needs no login', await p.getByRole('heading', { name: 'Sign in to WorkBuddy', exact: true }).count(), 0);
  await p.goto((ctx.parameters?.apiOrigin || 'https://recruitment.zhiyuanwangluo.online') + '/talent' + threadHash);
  await answer.first().waitFor({ timeout: 60000 });
  ctx.assert('New connection restores the same native WorkBuddy answer', await answer.allTextContents(), reply);
}
