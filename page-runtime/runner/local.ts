// One channel per mounted Page. Only a single-use binding ticket passes through
// the workspace. An interrupted operation is never sent a second time.
type Ticket = {userId: string; ticket: string};
type Pending = {finish: (error?: Error, data?: unknown) => void};
const disconnected = 'Connect the shared Superpower daemon, then refresh this page.';

export function localChannel(daemonUrl: string | undefined, issue: () => Promise<Ticket>, invalidate: () => void) {
  let connection: Promise<WebSocket> | undefined, active: WebSocket | undefined;
  let disposed = false, nextId = 0, delay = 1000;
  let reconnect: ReturnType<typeof setTimeout> | undefined, dirty: ReturnType<typeof setTimeout> | undefined;
  const pending = new Map<number, Pending>();
  function changed() {
    if (!dirty) dirty = setTimeout(() => {
      dirty = undefined;
      if (!disposed) invalidate();
    }, 40);
  }
  function connect(): Promise<WebSocket> {
    if (disposed) return Promise.reject(new Error('This page is closed.'));
    if (connection) return connection;
    clearTimeout(reconnect);
    const url = new URL('/api/agent-apps/local', daemonUrl ?? 'ws://127.0.0.1:4184');
    if (url.protocol !== 'ws:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      throw new Error('Local operations require a loopback connection.');
    const socket = new WebSocket(url);
    active = socket;
    connection = new Promise<WebSocket>((resolve, reject) => {
      let ready = false;
      const timer = setTimeout(() => fail(new Error('Local connection timed out.')), 12000);
      function fail(error: Error, retry = false) {
        if (active !== socket) return;
        clearTimeout(timer);
        active = undefined;
        connection = undefined;
        socket.close();
        reject(error);
        for (const req of pending.values()) req.finish(error);
        if (retry && !disposed) {
          reconnect = setTimeout(() => { void connect().then(changed).catch(() => {}); }, delay);
          delay = Math.min(30000, delay * 2);
        }
      }
      socket.onopen = async () => {
        try {
          const ticket = await issue();
          if (active === socket && !disposed) socket.send(JSON.stringify(ticket));
        } catch (error) { fail(error as Error); }
      };
      socket.onmessage = event => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'error') return fail(new Error(msg.message));
          if (msg.type === 'ready') {
            clearTimeout(timer);
            ready = true;
            delay = 1000;
            resolve(socket);
          } else if (ready && msg.type === 'changed') changed();
          else if (ready) pending.get(msg.id)?.finish(msg.error ? new Error(msg.error) : undefined, msg.data);
        } catch { fail(new Error('Invalid local response.')); }
      };
      socket.onclose = () => fail(new Error(ready ? 'Local connection interrupted. Check the result before retrying.' : disconnected), true);
    });
    return connection;
  }
  return {
    async call<T>(operation: string, params: object = {}): Promise<T> {
      if (!/^[a-z][a-z0-9_]{0,47}$/.test(operation)) throw new Error('Invalid local operation.');
      const socket = await connect();
      if (disposed || socket.readyState !== WebSocket.OPEN) throw new Error(disconnected);
      const id = ++nextId;
      const body = JSON.stringify({id, operation, params});
      if (new TextEncoder().encode(body).length > 65536) throw new Error('Local request exceeds 64 KiB.');
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error('Local operation timed out. Check its result before retrying.')), 12000);
        function finish(error?: Error, result?: unknown) {
          clearTimeout(timer);
          pending.delete(id);
          if (error) reject(error);
          else resolve(result as T);
        }
        pending.set(id, {finish});
        try { socket.send(body); } catch (error) { finish(error as Error); }
      });
    },
    dispose() {
      disposed = true;
      clearTimeout(reconnect);
      clearTimeout(dirty);
      active?.close();
    },
  };
}
