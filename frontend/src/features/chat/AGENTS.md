# Assistant sidebar

- Render assistant-ui Thread and ThreadList from the daemon protocol. Only render a composer when the runtime is ready.
- The runtime owns thread creation, history and resume. Frontend messages are in memory; the URL may hold the selected thread ID. Do not persist chats, messages, attachments or credentials in browser storage.
- Keep the runtime provider mounted during Talent navigation. Exercise text, tool events and attachments in a browser for changes to the event mapping.
