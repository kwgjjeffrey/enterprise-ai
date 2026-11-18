import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AssistantRuntimeProvider, ThreadListPrimitive, useExternalStoreRuntime } from "@assistant-ui/react";
import { ChevronDownIcon, SquarePenIcon } from "lucide-react";
import { Thread } from "@/components/assistant-ui/elements/thread.aui";
import { ThreadList } from "@/components/assistant-ui/elements/thread-list.aui";
import { Button } from "@/components/ui/button";
import { CollapsibleRoot, CollapsibleTrigger, CollapsibleContent } from "@/components/assistant-ui/elements/collapsible-root";
import { useNavigate } from "react-router-dom";
import { describeAgentPage, pageError, usePageBridge } from "./page-bridge";
import { invalidateReads } from "@/lib/api";
import { StructuredPromptInput } from "@/components/assistant-ui/structured-prompt";
import { LocalPathContext, useChatDraft } from "./draft-context";

const threadComponents = { ComposerInput: StructuredPromptInput };

function toThreadMessage({ id, role, content }) {
  return { id, role, content };
}

function upsert(messages, entry) {
  return messages.some(({ id }) => id === entry.id)
    ? messages.map((message) => message.id === entry.id ? entry : message)
    : [...messages, entry];
}

export function CodexChat({ daemonUrl, setup, closeAction, userId }) {
  const navigate = useNavigate();
  const pageBridge = usePageBridge();
  const draft = useChatDraft();
  const [selected, setSelected] = useState(() => new URLSearchParams(location.hash.slice(1)).get("thread") ?? "");
  const [threads, setThreads] = useState([]);
  const [messages, setMessages] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(Boolean(selected));
  const [connection, setConnection] = useState("connecting");
  const [reconnect, setReconnect] = useState(0);
  const [run, setRun] = useState("");
  const [feedback, setFeedback] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyBrowsing, setHistoryBrowsing] = useState(false);
  const switcherRef = useRef(null);
  const titleRef = useRef(null);
  const browsingStartHeight = useRef(0);
  useLayoutEffect(() => {
    if (!historyOpen || !historyBrowsing) return;
    const switcher = switcherRef.current;
    if (!switcher) return;
    const from = browsingStartHeight.current;
    const to = switcher.getBoundingClientRect().height;
    let expansion;
    if (from > 0 && to > from && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // Measure both layouts, then animate before paint so full-height flex never jumps.
      expansion = switcher.animate(
        [{ maxHeight: `${from}px` }, { maxHeight: `${to}px` }],
        { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
    }
    return () => expansion?.cancel();
  }, [historyOpen, historyBrowsing]);
  useEffect(() => {
    const switcher = switcherRef.current;
    if (!switcher || connection !== 'ready') return;
    const forwardWheel = (event) => {
      if (!event.deltaY || event.ctrlKey || event.shiftKey || event.defaultPrevented) return;
      let viewport = switcher.querySelector('[data-slot="aui_thread-list-scroll"]');
      // The list keeps its native wheel action. Header, search and gutters forward
      // to that same viewport because it is not their scrolling ancestor.
      if (viewport?.contains(event.target)) return;
      if (!historyOpen) {
        if (event.deltaY < 0) return;
        flushSync(() => openHistory(true));
        viewport = switcher.querySelector('[data-slot="aui_thread-list-scroll"]');
      }
      if (!viewport) return;
      if (event.cancelable) event.preventDefault();
      const unit = event.deltaMode === 1 ? (Number.parseFloat(getComputedStyle(viewport).lineHeight) || 20)
        : event.deltaMode === 2 ? viewport.clientHeight : 1;
      viewport.scrollTop += event.deltaY * unit;
      if (event.deltaY > 0) expandHistoryForBrowsing();
    };
    switcher.addEventListener('wheel', forwardWheel, { passive: false });
    return () => switcher.removeEventListener('wheel', forwardWheel);
  }, [connection, historyOpen, historyBrowsing]);
  useEffect(()=>{if(draft.pending){setHistoryOpen(false);setHistoryBrowsing(false);}},[draft.pending?.id]);
  const socketRef = useRef(null);
  const tabId = useRef(crypto.randomUUID());
  const activeTurn = useRef(false);
  const selectedRef = useRef(selected);
  const [pathPickerAvailable,setPathPickerAvailable]=useState(false);
  const pathRequests=useRef(new Map());

  function pickLocalPath(kind) {
    const socket=socketRef.current;
    if (!pathPickerAvailable || socket?.readyState!==WebSocket.OPEN) return Promise.reject(new Error("Update and connect Recruitment Superpower to choose a local path."));
    const requestId=crypto.randomUUID();
    return new Promise((resolve,reject)=>{
      pathRequests.current.set(requestId,{resolve,reject});
      socket.send(JSON.stringify({type:'local.pickPath',requestId,kind}));
    });
  }

  function setThread(id) {
    selectedRef.current = id;
    setSelected(id);
    // The URL holds only the selected ID. Codex owns and serves all history.
    const { pathname, search } = window.location;
    const hash = id ? new URLSearchParams({ thread: id }).toString() : "";
    navigate({ pathname, search, hash }, { replace: true });
  }

  useEffect(() => {
    let disposed = false;
    let retry;

    function connect() {
      const address = new URL(daemonUrl);
      address.searchParams.set("tabId",tabId.current);
      const socket = new WebSocket(address);
      socketRef.current = socket;
      let reachedDaemon = false;
      let restoreThread = selectedRef.current;

      socket.onopen = () => {
        reachedDaemon = true;
        setConnection("connecting");
      };

      socket.onmessage = ({ data }) => {
        const event = JSON.parse(data);
        if(event.type==='local.path'){
          const pending=pathRequests.current.get(event.requestId);
          pathRequests.current.delete(event.requestId);
          if(event.error)pending?.reject(new Error(event.error));else pending?.resolve(event.path??null);
          return;
        }
        if (event.type === "page.invoke") {
          Promise.resolve().then(() => pageBridge?.invoke(event.request))
            .catch(() => pageError("PAGE_ERROR", "The page could not handle the request."))
            .then((result) => {
              if (disposed || socket.readyState !== WebSocket.OPEN) return;
              socket.send(JSON.stringify({
                type: "page.result", requestId: event.requestId,
                result: result ?? pageError("PAGE_NOT_ACTIVE", "No page is connected."),
              }));
            });
          return;
        }
        if (event.type === "ready") {
          setPathPickerAvailable(event.localPaths===true);
          setConnection(event.authenticated ? "ready" : "login");
          if (event.authenticated) setFeedback("");
          if (event.pageBridge && pageBridge) socket.send(JSON.stringify({ type: "page.ready" }));
          if (event.authenticated) socket.send(JSON.stringify({ type: "list" }));
          return;
        }
        if (event.type === "threads") {
          setThreads(event.threads);
          if (restoreThread && restoreThread === selectedRef.current && !activeTurn.current) {
            if (event.threads.some(({ id }) => id === restoreThread)) {
              setMessages([]);
              setLoadingHistory(true);
              socket.send(JSON.stringify({ type: "read", threadId: selectedRef.current }));
            } else {
              setThread("");
              setLoadingHistory(false);
            }
          }
          restoreThread = "";
          return;
        }
        if (event.type === "listError") {
          setLoadingHistory(false);
          setFeedback(event.message);
          return;
        }
        if (event.type === "historyItem" || event.type === "historyDone" || event.type === "historyError") {
          if (event.threadId !== selectedRef.current) return;
          if (event.type === "historyItem") {
            setMessages((current) => upsert(current, event.message));
          } else {
            setLoadingHistory(false);
            if (event.type === "historyError") setFeedback(event.message);
          }
          return;
        }
        if (event.type === "notice" || event.type === "stopFailed") {
          setFeedback(event.message);
          if (event.type === "stopFailed") setRun("running");
          return;
        }

        if (event.type === "thread" && activeTurn.current) {
          setThread(event.id);
        } else if (event.type === "message" && activeTurn.current) {
          setMessages((current) => upsert(current, event.message));
        } else if (event.type === "delta" && activeTurn.current) {
          setMessages((current) => {
            const previous = current.find(({ id }) => id === event.id);
            return upsert(current, {
              id: event.id, role: "assistant",
              content: [{ type: "text", text: (previous?.content[0]?.text ?? "") + event.text }],
            });
          });
        } else if (event.type === "done" || event.type === "error") {
          activeTurn.current = false;
          setRun("");
          if (event.type === "done") { socket.send(JSON.stringify({ type: "list" })); invalidateReads(); }
          if (event.type === "error" || event.status === "failed") {
            setFeedback(event.message || "Codex could not finish this response.");
          } else if (event.status === "interrupted") {
            setFeedback("Response stopped.");
          } else if (event.status === "completed") {
            setFeedback("");
          }
        }
      };

      socket.onclose = () => {
        setPathPickerAvailable(false);
        for(const pending of pathRequests.current.values())pending.reject(new Error('Local connection closed. Choose the file again after reconnecting.'));
        pathRequests.current.clear();
        if (disposed) return;
        if (activeTurn.current) setFeedback("Connection lost. The response was interrupted.");
        activeTurn.current = false;
        setRun("");
        setLoadingHistory(false);
        setConnection("offline");
        setHistoryOpen(false);
        setHistoryBrowsing(false);
        retry = setTimeout(connect, 2200);
      };
    }

    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      const socket = socketRef.current;
      if (socket) {
        socket.onmessage = null;
        socket.onopen = null;
        socket.close();
      }
    };
  }, [daemonUrl, pageBridge, reconnect]);

  function selectChat(id) {
    if (activeTurn.current || loadingHistory) return;
    runtime.thread.composer.setText("");
    if (id !== selectedRef.current) {
      setMessages([]);
      setThread(id);
      setLoadingHistory(Boolean(id));
      if (id) socketRef.current.send(JSON.stringify({ type: "read", threadId: id }));
    }
    setFeedback("");
  }

  function closeHistory(restoreFocus = false) {
    if (restoreFocus && switcherRef.current?.contains(document.activeElement)) titleRef.current?.focus();
    setHistoryOpen(false);
    setHistoryBrowsing(false);
  }

  function openHistory(open) {
    setHistoryOpen(open);
    if (!open) setHistoryBrowsing(false);
    if (open && socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify({ type: "list" }));
    }
  }

  function expandHistoryForBrowsing() {
    if (historyBrowsing) return;
    browsingStartHeight.current = switcherRef.current?.getBoundingClientRect().height ?? 0;
    setHistoryBrowsing(true);
  }

  function browseAfterWheel(event) {
    if (historyBrowsing || event.deltaY <= 0 || event.ctrlKey || event.shiftKey || event.defaultPrevented) return;
    const viewport = switcherRef.current?.querySelector('[data-slot="aui_thread-list-scroll"]');
    // A scrollable list expands only after its native scroll has actually moved.
    // A short list can still honor downward browsing intent without consuming input.
    if (viewport && viewport.scrollHeight <= viewport.clientHeight + 1) expandHistoryForBrowsing();
  }

  async function send(message) {
    const text = message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n").trim();
    const socket = socketRef.current;
    if (!text || activeTurn.current || loadingHistory || connection !== "ready" || socket?.readyState !== WebSocket.OPEN) return;

    const entry = { id: crypto.randomUUID(), role: "user", content: [{ type: "text", text }] };
    socket.send(JSON.stringify({ type: "send", threadId: selectedRef.current || null, text,
      pageContext: describeAgentPage(window.location.pathname, window.location.search), userId,
    }));
    activeTurn.current = true;
    setMessages((current) => [...current, entry]);
    setFeedback("");
    setRun("running");
  }

  async function stop() {
    if (run === "stopping" || socketRef.current?.readyState !== WebSocket.OPEN) return;
    socketRef.current.send(JSON.stringify({ type: "stop" }));
    setRun("stopping");
  }

  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage: toThreadMessage,
    isLoading: loadingHistory,
    isRunning: Boolean(run),
    isDisabled: connection !== "ready" || loadingHistory,
    onNew: send,
    onCancel: stop,
    adapters: {
      threadList: {
        threadId: selected || undefined,
        threads: threads.map(({ id, title }) => ({ id, title, status: "regular" })),
        onSwitchToNewThread: () => selectChat(""),
        onSwitchToThread: selectChat,
      },
    },
  });

  const connectionLabel = {
    connecting: "Connecting",
    offline: "Local daemon offline",
    login: "Sign in required",
    ready: "Local Codex connected",
  }[connection];

  const ready = connection === "ready";
  const sessionTitle = threads.find(({ id }) => id === selected)?.title
    || messages.find(({ role }) => role === "user")?.content.find(({ type }) => type === "text")?.text
    || (selected ? "Conversation" : "New chat");
  const switchingDisabled = Boolean(run) || loadingHistory;
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <LocalPathContext.Provider value={{available:ready&&pathPickerAvailable,pick:pickLocalPath}}>
      <CollapsibleRoot className="chat-session-switcher" ref={switcherRef} open={historyOpen} data-history-open={historyOpen}
        data-history-browsing={historyOpen && historyBrowsing}
        disabled={!ready} onOpenChange={openHistory}
        onPointerLeave={(event) => { if (event.pointerType !== "touch") closeHistory(true); }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && historyOpen) {
            event.preventDefault();
            event.stopPropagation();
            closeHistory(true);
          }
        }}>
      <header className="chat-heading">
        <h2 id="chat-title">
          <CollapsibleTrigger ref={titleRef} render={<Button variant="ghost" className="chat-session-title" />}
            title={sessionTitle} aria-label={`Conversations: ${sessionTitle}`}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse" && ready && !historyOpen) openHistory(true);
            }}>
            <span className="chat-session-name">{sessionTitle}</span>
            <ChevronDownIcon className="chat-session-chevron" aria-hidden="true" />
          </CollapsibleTrigger>
        </h2>
        <div className="chat-heading-actions">
          {ready && (
            <ThreadListPrimitive.New render={
              <Button type="button" size="icon-sm" variant="ghost" title="New chat" aria-label="New chat"
                disabled={switchingDisabled} />
            }>
              <SquarePenIcon aria-hidden="true" />
            </ThreadListPrimitive.New>
          )}
          {closeAction}
        </div>
      </header>
      <CollapsibleContent className="chat-history-panel">
        <section className="chat-history" aria-label="Conversations" onWheel={browseAfterWheel}
          onScrollCapture={(event) => { if (event.target.scrollTop > 0) expandHistoryForBrowsing(); }}>
          <ThreadList disabled={switchingDisabled} showNew={false} />
          {threads.length === 0 && <p className="chat-help">No conversations yet.</p>}
          {switchingDisabled && <p className="chat-help" role="status">{run ? "Wait for the response to finish before switching." : "Loading conversation…"}</p>}
        </section>
      </CollapsibleContent>
      </CollapsibleRoot>
      {!ready && <span className="sr-only" role="status">{connectionLabel}</span>}
      {ready ? (<>
        <div className="chat-thread">
          <Thread key={selected} autoFocus={false} components={threadComponents} />
        </div>
      </>) : (
        <section className="chat-connect" aria-label="Connect local Codex">
          {connection === "connecting" && <p className="chat-help">Checking for the local daemon…</p>}
          {connection === "offline" && (
            <>
              <h2>Connect local Codex</h2>
              <p className="chat-help">Start the local daemon to chat with Codex.</p>
              {setup}
            </>
          )}
          {connection === "login" && (
            <>
              <h2>Sign in to Codex</h2>
              <p className="chat-help">Run <code>codex login</code> in your terminal, then reconnect.</p>
            </>
          )}
          {(connection === "offline" || connection === "login") && (
            <Button type="button" variant="outline" size="sm" onClick={() => {
              setFeedback("");
              setConnection("connecting");
              setReconnect((value) => value + 1);
            }}>Reconnect</Button>
          )}
        </section>
      )}
      {(feedback || run === "stopping") && (
        <p className="chat-feedback" role="status">{run === "stopping" ? "Stopping…" : feedback}</p>
      )}
      </LocalPathContext.Provider>
    </AssistantRuntimeProvider>
  );
}
