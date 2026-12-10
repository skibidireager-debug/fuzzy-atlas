// Mocks the OpenAI API to test chat streaming and agent mode without a real key.
const fs = require('fs'); const path = require('path');
const { app } = require('electron');
const { settings } = require('../src/store');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async ({ win, tabs, navigate, activeWC }) => {
  settings.update({ geminiKey: 'AIza-test', provider: 'gemini' });
  let agentCalls = 0; let lastSystem = '';
  global.fetch = async (url, opts) => {
    console.log('FETCH', url, opts.headers.Authorization);
    const body = JSON.parse(opts.body);
    lastSystem = body.messages[0].content;
    if (body.stream) {
      const chunks = ['This page is ', 'about **Lisbon hotels**.\n\n- point one\n- point two'];
      const stream = new ReadableStream({ start(c) { for (const t of chunks) c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`)); c.enqueue(new TextEncoder().encode('data: [DONE]\n\n')); c.close(); } });
      return new Response(stream, { status: 200 });
    }
    agentCalls++;
    const user = body.messages[1].content;
    const id = (user.match(/\[(\d+)\] <input/) || [])[1];
    const act = agentCalls === 1 ? { thought: 'type the city', action: 'type', id: Number(id), text: 'Lisbon', submit: false } : { action: 'done', answer: 'Typed Lisbon into the search box.' };
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(act) } }] }), { status: 200 });
  };
  const ui = win.webContents; const js = (c) => ui.executeJavaScript(c);
  try {
    await js(`document.getElementById('modal-close').click()`);
    navigate([...tabs.keys()][0], 'file://' + path.join(__dirname, 'page.html'));
    await sleep(1500);
    await js(`document.getElementById('ask-btn').click(); document.getElementById('sb-input').value='Summarize'; document.getElementById('sb-form').requestSubmit();`);
    await sleep(1000);
    console.log('CHAT:', await js(`document.getElementById('messages').innerText`));
    console.log('SYSTEM HAS PAGE:', lastSystem.includes('Lisbon hotels'));
    await js(`document.getElementById('agent-toggle').click(); document.getElementById('sb-input').value='type Lisbon in search'; document.getElementById('sb-form').requestSubmit();`);
    await sleep(4000);
    console.log('AGENT:', await js(`document.getElementById('messages').innerText`));
    console.log('INPUT VALUE:', await activeWC().executeJavaScript(`document.querySelector('input').value`));
    fs.writeFileSync('/tmp/shots/5-agent.png', (await ui.capturePage()).toPNG());
    fs.writeFileSync('/tmp/shots/5-page.png', (await activeWC().capturePage()).toPNG());
  } catch (e) { console.log('ERR', e); }
  settings.update({ geminiKey: null, provider: 'gemini' });
  app.exit(0);
};
