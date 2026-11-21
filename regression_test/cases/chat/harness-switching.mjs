export const USECASE = {
  name: 'Switch native Agent providers without mixing conversations',
  description: 'Use the real API and installed daemon. Exercise the Omni provider selector, keyboard/Escape/focus, narrow width, URL reload, native MyFlicker health and WorkBuddy account status, then return to Codex. No fabricated runtime frames or business writes.',
};
export const META = {
  id: 'ats.chat.harness-switching', module: 'chat/providers', surface: 'gui', priority: 'critical',
  origin: 'requirement', status: 'trial', effects: 'isolated-write', cost: 'slow', locks: ['write:chat-fixture'],
  affectedPaths: ['frontend/src/features/chat', 'skill/recruitment-superpower/local-runtime/src/chat.rs', 'skill/recruitment-superpower/utils/agent_harness.py'],
};
export const REQUIREMENTS = { api: { state: 'ready' }, fixtures: { state: 'ready' } };
export async function run(ctx) {
  const p = ctx.page, events = [];
  p.on('websocket', ws => {
    if (ws.url().includes('/api/chat')) ws.on('framereceived', event => {
      try { events.push({ agent: new URL(ws.url()).searchParams.get('agent') || 'codex', ...JSON.parse(String(event.payload)) }); } catch {}
    });
  });
  await p.goto(ctx.parameters.apiOrigin + '/talent');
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
    await p.getByRole('button', { name: /^Conversations:/ }).click();
    await p.getByText('No conversations yet.', { exact: true }).waitFor();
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
  if (!wb?.authenticated) {
    await p.getByRole('heading', { name: 'Sign in to WorkBuddy', exact: true }).waitFor();
    ctx.assert('Unauthenticated WorkBuddy does not render a composer', await editor.count(), 0);
    ctx.assert('Native WorkBuddy sign-in is available', await p.getByRole('button', { name: 'Sign in to WorkBuddy', exact: true }).isEnabled(), true);
  }
  await ctx.screenshot('Native provider selection and account state');
  await selector.click(); await p.getByRole('option', { name: 'Codex', exact: true }).click();
  await editor.waitFor();
  ctx.assert('Returning to Codex clears the other provider URL', new URL(p.url()).hash, '');
  ctx.assert('Codex composer is available after provider teardown', await editor.isVisible(), true);
}
