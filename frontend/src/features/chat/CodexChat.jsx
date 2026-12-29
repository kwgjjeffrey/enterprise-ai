import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AssistantRuntimeProvider, MessageNotSentError, ThreadListPrimitive, useAuiState, useExternalStoreRuntime } from "@assistant-ui/react";
import { ChevronDownIcon, Link2, PlusIcon } from "lucide-react";
import { Thread } from "@/components/assistant-ui/elements/thread.aui";
import { ThreadList } from "@/components/assistant-ui/elements/thread-list.aui";
import { Button } from "@/components/ui/button";
import { CollapsibleRoot, CollapsibleTrigger, CollapsibleContent } from "@/components/assistant-ui/elements/collapsible-root";
import { useLocation, useNavigate } from "react-router-dom";
import { describeAgentPage, pageError, usePageBridge } from "./page-bridge";
import { invalidateReads } from "@/lib/api";
import { StructuredPromptInput } from "@/components/assistant-ui/structured-prompt";
import { LocalPathContext, PromptProjectionContext, useChatDraft } from "./draft-context";
import { groupToolMessages, imageInput } from './message-content';
import { useCurrentObject } from "./object-context";
import { objectDocument, objectTurn, readObjectTurn, readableTitle } from "./semantic-objects";
import { ReferenceButton, ReferenceInspector } from "./ReferenceInspector";
import { historyReader, resolveDraft } from "./reference-snapshot";
import { contextLabel, threadTitle, userText } from "./office-context";
import { ChatImageAttachmentAdapter } from './image-attachments';
import { ComposerAddAttachment } from '@/components/assistant-ui/elements/attachment.aui';
import { DisplayToUserCards } from './DisplayToUserCards';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/omni/ui/select';

const agents = [{ id: 'codex', name: 'Codex' }, { id: 'myflicker', name: 'MyFlicker' }, { id: 'workbuddy', name: 'WorkBuddy' }, { id: 'orca', name: 'Orca' }];

const AgentSelectionContext = createContext(null);

function ComposerAgentSelector() {
  const { agent, selectAgent, disabled, available } = useContext(AgentSelectionContext);
  return (
    <Select value={agent} onValueChange={selectAgent} disabled={disabled}>
      <SelectTrigger className="chat-agent-select" aria-label="Agent"><SelectValue /></SelectTrigger>
      <SelectContent side="top" align="end">
        {agents.map(({ id, name }) => <SelectItem key={id} value={id} disabled={!available.includes(id)}>{name}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function ComposerContext() {
  const { pathname, search } = useLocation();
  const current = useCurrentObject();
  const draft = useChatDraft();
  const projection = useContext(PromptProjectionContext);
  const hasObjects = useAuiState(s => projection?.current?.text === s.composer.text && Boolean(projection.current.fields.length));
  const label = !hasObjects && contextLabel(describeAgentPage(pathname, search).asset_path);
  return <>
    <ComposerAddAttachment />
    {label && <Button variant="ghost" size="sm" type="button" className="chat-page-context"
        title={"Reference " + label.toLowerCase()} aria-label={"Reference " + label.toLowerCase()}
        onClick={() => { const source=current(); if(source)draft.insert(objectDocument(source)); }}>
      <Link2 aria-hidden="true" size={13} />{label}
    </Button>}
  </>;
}
function UserText({ text }) {
  const { references: spans, snapshot, readSnapshot } = useAuiState(s => s.message.metadata.custom) ?? {};
  if (!spans?.length) return <span className="whitespace-pre-wrap">{text}</span>;
  let from = 0;
  const parts = [];
  for (const span of spans) {
    const { start, end } = span;
    parts.push(text.slice(from, start), <ReferenceButton key={start} target={{span, snapshot, readSnapshot, text}} />);
    from = end;
  }
  return <span className="whitespace-pre-wrap">{parts}{text.slice(from)}</span>;
}
const threadComponents = { UserText, ComposerInput: StructuredPromptInput, ComposerExtra: ComposerContext, ComposerActions: ComposerAgentSelector, ResultContent: DisplayToUserCards };
const imageAdapter=new ChatImageAttachmentAdapter();

function toThreadMessage({ id, role, content, snapshot, readSnapshot }) {
  if (role !== "user") return {id,role,content};
  const first = content.find(part => part.type === "text");
  const projection = first && readObjectTurn(first.text, first.textElements);
  return {
    id,role,
    metadata: {custom: {references: projection?.spans, snapshot, readSnapshot}},
    content: content.map(part => part.type==="text" ? {...part, text:part === first && projection ? projection.text : userText(part.text)} : part),
  };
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
  const projection = useRef(null);
  const resolving = useRef(null);
  const objectView = useRef(false);
  const referenceContext = useRef(false);
  const readableReferences = useRef(false);
  const [agent, setAgent] = useState(() => {
    const value = new URLSearchParams(location.hash.slice(1)).get('agent');
    return agents.some(({ id }) => id === value) ? value : 'codex';
  });
  const [availableAgents, setAvailableAgents] = useState(['codex']);
  const [authenticating, setAuthenticating] = useState(false);
  const [canSend, setCanSend] = useState(true);
  const agentName = agents.find(({ id }) => id === agent).name;
  const [selected, setSelected] = useState(() => new URLSearchParams(location.hash.slice(1)).get("thread") ?? "");
  const [threads, setThreads] = useState([]);
  const [messages, setMessages] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(Boolean(selected));
  const [listState, setListState] = useState("loading");
  const [historyProblem, setHistoryProblem] = useState("");
  const restoreThread = useRef(selected);
  const pendingSend = useRef(null);
  const [draftTransfer, setDraftTransfer] = useState(null);
  const interrupted = useRef(false);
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
    const switcher = switcherRef.current;
    const host = switcher?.parentElement;
    const history = switcher?.querySelector('.chat-history');
    if (!historyOpen || !switcher || !host || !history) return;
    const header = switcher.querySelector('.chat-heading');
    const list = history.querySelector('[data-slot="aui_thread-list-root"]');
    const viewport = history.querySelector('[data-slot="aui_thread-list-scroll"]');
    const fields = viewport?.querySelector('fieldset');
    const number = (style, key) => Number.parseFloat(style[key]) || 0;
    const edges = (element) => {
      if (!element) return 0;
      const style = getComputedStyle(element);
      return number(style, 'paddingTop') + number(style, 'paddingBottom')
        + number(style, 'borderTopWidth') + number(style, 'borderBottomWidth');
    };
    const outerHeight = (element) => {
      if (!element) return 0;
      const style = getComputedStyle(element);
      return element.getBoundingClientRect().height + number(style, 'marginTop') + number(style, 'marginBottom');
    };
    const measure = () => {
      // The scroll viewport always has the final height. Only its outer clip grows.
      const feedback = host.querySelector(':scope > .chat-feedback');
      const available = Math.max(0, host.clientHeight - outerHeight(header) - edges(switcher) - outerHeight(feedback));
      switcher.style.setProperty('--chat-history-space', `${available}px`);
      const controls = list ? Array.from(list.children).filter((child) => child !== viewport) : [];
      const gap = list ? number(getComputedStyle(list), 'rowGap') : 0;
      const notices = Array.from(history.children).filter((child) => child !== list);
      const compact = edges(history) + notices.reduce((sum, child) => sum + outerHeight(child), 0)
        + edges(list) + controls.reduce((sum, child) => sum + outerHeight(child), 0)
        + gap * controls.length + edges(viewport) + outerHeight(fields);
      switcher.style.setProperty('--chat-history-compact', `${compact}px`);
    };
    const observer = new ResizeObserver(measure);
    [host, header, fields, ...Array.from(history.querySelectorAll(':scope > .chat-help'))]
      .filter(Boolean).forEach((element) => observer.observe(element));
    measure();
    return () => observer.disconnect();
  }, [historyOpen, loadingHistory, listState, historyProblem, run, feedback, threads.length]);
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
  useEffect(()=>{if(draft.pending){setHistoryOpen(false);setHistoryBrowsing(false);}},[draft.pending?.id]);
  const socketRef = useRef(null);
  const tabId = useRef(crypto.randomUUID());
  const activeTurn = useRef(false);
  const selectedRef = useRef(selected);
  const [pathPickerAvailable,setPathPickerAvailable]=useState(false);
  const [imageInputAvailable,setImageInputAvailable]=useState(false);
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

  function setThread(id, selectedAgent = agent) {
    selectedRef.current = id;
    setSelected(id);
    // The URL holds only provider identity and the selected native ID.
    const { pathname, search } = window.location;
    const hash = new URLSearchParams({ ...(selectedAgent !== 'codex' ? { agent: selectedAgent } : {}), ...(id ? { thread: id } : {}) }).toString();
    navigate({ pathname, search, hash }, { replace: true });
  }

  useEffect(() => {
    let disposed = false;
    let retry;

    function connect() {
      const address = new URL(daemonUrl);
      address.searchParams.set("tabId",tabId.current);
      address.searchParams.set('agent', agent);
      const socket = new WebSocket(address);
      socketRef.current = socket;
      let unavailable = false;
      restoreThread.current = selectedRef.current;

      socket.onopen = () => {
        setConnection("connecting");
      };

      socket.onmessage = ({ data }) => {
        const event = JSON.parse(data);
        if (event.type === 'agents') {
          const supported = event.agents.map(({ id }) => id);
          setAvailableAgents(supported);
          if (!supported.includes(agent)) {
            unavailable = true;
            setFeedback(`Update Recruitment Superpower to use ${agentName}.`);
            socket.close();
          }
          return;
        }
        if (event.type === 'error' && event.code === 'AGENT_UNAVAILABLE') {
          unavailable = true;
          setFeedback(event.message);
          socket.close();
          return;
        }
        if (event.type === 'authenticating') { setAuthenticating(true); setFeedback('Complete sign-in in the opened browser window.'); return; }
        if(event.type==='local.path'){
          const pending=pathRequests.current.get(event.requestId);
          pathRequests.current.delete(event.requestId);
          if(event.error)pending?.reject(new Error(event.error));else pending?.resolve(event.path??null);
          return;
        }
        if (event.type === "page.invoke") {
          const origin = activeTurn.current && selectedRef.current
            ? { agent, threadId: selectedRef.current } : undefined;
          const readingReferences = activeTurn.current === "references";
          Promise.resolve().then(() => pageBridge?.invoke(event.request, origin, readingReferences))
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
          objectView.current = agent === "codex" && event.objectView === true;
          referenceContext.current = objectView.current && event.referenceContext === true;
          readableReferences.current = !referenceContext.current || event.referenceText === true;
          setAuthenticating(false);
          setCanSend(event.canSend !== false);
          setImageInputAvailable(event.imageInput===true);
          setPathPickerAvailable(event.localPaths===true);
          setConnection(event.authenticated ? "ready" : "login");
          if (event.authenticated) {
            setListState("loading");
            setLoadingHistory(Boolean(restoreThread.current));
            if (!interrupted.current) setFeedback("");
          }
          if (event.pageBridge && pageBridge) socket.send(JSON.stringify({ type: "page.ready" }));
          if (event.authenticated) socket.send(JSON.stringify({ type: "list" }));
          return;
        }
        if (event.type === "threads") {
          setThreads(event.threads.map((item) => ({ ...item, title: readableTitle(threadTitle(item.title)) })));
          setListState("ready");
          const target = restoreThread.current;
          if (target && target === selectedRef.current && !activeTurn.current) {
            if (event.threads.some(({ id }) => id === target)) {
              restoreThread.current = "";
              setHistoryProblem("");
              setMessages([]);
              setLoadingHistory(true);
              socket.send(JSON.stringify({ type: "read", threadId: selectedRef.current }));
            } else {
              // A message link can point to a native conversation on another device.
              // Keep its locator intact and never substitute an unrelated session.
              setLoadingHistory(false);
              setHistoryProblem("This conversation is unavailable on this device.");
            }
          }
          return;
        }
        if (event.type === "listError") {
          setListState("error");
          if (restoreThread.current) {
            setLoadingHistory(false);
            setHistoryProblem("Could not load this conversation.");
          }
          return;
        }
        if (event.type === "historyItem" || event.type === "historyDone" || event.type === "historyError") {
          if (event.threadId !== selectedRef.current) return;
          if (event.type === "historyItem") {
            const item = event.message;
            if (item.role === "user" && item.referenceHistory) {
              item.readSnapshot = historyReader(socket, event.threadId, item.id);
            }
            setMessages((current) => upsert(current, item));
          } else {
            setLoadingHistory(false);
            if (event.type === "historyError") {
              restoreThread.current = event.threadId;
              setHistoryProblem(event.message || "Could not load this conversation.");
            }
          }
          return;
        }
        if (event.type === "notice" || event.type === "stopFailed") {
          setFeedback(event.message);
          if (event.type === "stopFailed") setRun("running");
          return;
        }

        // A thread ID acknowledges creation/resume, not acceptance of the turn.
        // Resolve only on output or completion. A pre-turn rejection goes back
        // through assistant-ui so its original attachments follow the draft.
        if (pendingSend.current && ["message", "delta", "done", "error"].includes(event.type)) {
          const pending = pendingSend.current;
          pendingSend.current = null;
          if (event.type === "error") {
            const missing = event.code === "THREAD_UNAVAILABLE" ||
              event.message === "This ATS conversation could not be found.";
            if (missing && selectedRef.current) {
              restoreThread.current = selectedRef.current;
              setHistoryProblem("This conversation is unavailable on this device.");
            }
            pending.reject(new Error(missing ? "Not sent. Your draft was kept." :
              event.message || "Not sent. Your draft was kept."));
          } else {
            pending.resolve();
            setRun(current => current === "waiting" ? "running" : current);
          }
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
            setFeedback(event.message || `${agentName} could not finish this response.`);
          } else if (event.status === "interrupted") {
            setFeedback("Response stopped.");
          } else if (event.status === "completed") {
            setFeedback("");
          }
        }
      };

      socket.onclose = () => {
        resolving.current?.abort();
        objectView.current = false;
        referenceContext.current = false;
        readableReferences.current = false;
        setImageInputAvailable(false);
        setPathPickerAvailable(false);
        for(const pending of pathRequests.current.values())pending.reject(new Error('Local connection closed. Choose the file again after reconnecting.'));
        pathRequests.current.clear();
        if (disposed) return;
        setAuthenticating(false);
        if (activeTurn.current) {
          interrupted.current = true;
          setFeedback(pendingSend.current
            ? "Connection lost. Check the conversation before sending again."
            : "Connection lost. The response was interrupted.");
          pendingSend.current?.resolve();
          pendingSend.current = null;
        }
        activeTurn.current = false;
        setRun("");
        setLoadingHistory(false);
        setConnection("offline");
        setHistoryOpen(false);
        setHistoryBrowsing(false);
        if (!unavailable) retry = setTimeout(connect, 2200);
      };
    }

    connect();
    return () => {
      disposed = true;
      pendingSend.current?.resolve();
      pendingSend.current = null;
      resolving.current?.abort();
      objectView.current = false;
      referenceContext.current = false;
      readableReferences.current = false;
      clearTimeout(retry);
      const socket = socketRef.current;
      if (socket) {
        socket.onmessage = null;
        socket.onopen = null;
        socket.onclose = null;
        socket.close();
      }
    };
  }, [daemonUrl, pageBridge, reconnect, agent]);

  function selectAgent(id) {
    if (id === agent || activeTurn.current || resolving.current || loadingHistory) return;
    projection.current = null;
    runtime.thread.composer.reset();
    restoreThread.current = "";
    interrupted.current = false;
    setHistoryProblem("");
    setListState("loading");
    setThread('', id);
    setAgent(id);
    setThreads([]);
    setMessages([]);
    setFeedback('');
    setConnection('connecting');
    setImageInputAvailable(false);
    setPathPickerAvailable(false);
    setCanSend(false);
    setAuthenticating(false);
    setHistoryOpen(false);
    setHistoryBrowsing(false);
  }

  function selectChat(id) {
    if (activeTurn.current || resolving.current || loadingHistory) return;
    closeHistory(true);
    if (id === selectedRef.current && !historyProblem) return;
    // Only carry a rejected draft into a new chat when the user chooses it.
    if (!id && historyProblem) {
      const { text, attachments } = runtime.thread.composer.getState();
      setDraftTransfer({ target: id, text, attachments });
    } else {
      projection.current = null;
    }
    runtime.thread.composer.reset();
    interrupted.current = false;
    restoreThread.current = "";
    setHistoryProblem("");
    setMessages([]);
    setThread(id);
    setLoadingHistory(Boolean(id));
    if (id) socketRef.current.send(JSON.stringify({ type: "read", threadId: id }));
    setFeedback("");
  }

  function closeHistory(restoreFocus = false) {
    if (restoreFocus && switcherRef.current?.contains(document.activeElement)) titleRef.current?.focus();
    setHistoryOpen(false);
    setHistoryBrowsing(false);
  }

  function refreshHistory() {
    if (socketRef.current?.readyState !== WebSocket.OPEN) return;
    setListState("loading");
    if (restoreThread.current) {
      if (!interrupted.current) setFeedback("");
      setLoadingHistory(true);
    }
    socketRef.current.send(JSON.stringify({ type: "list" }));
  }

  function openHistory(open) {
    setHistoryOpen(open);
    if (!open) setHistoryBrowsing(false);
    if (open && listState !== "loading" && !loadingHistory && !historyProblem) refreshHistory();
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
    const originalText = message.content.filter(part => part.type === "text").map(part => part.text).join("\n");
    const text = originalText.trim();
    const socket = socketRef.current;
    const pageContext = describeAgentPage(window.location.pathname, window.location.search);
    const threadId = selectedRef.current || null;
    const draft = projection.current;
    const controller = new AbortController();
    try {
      if (threadId && (historyProblem || restoreThread.current))
        throw new Error("Not sent. Retry the conversation or start a new chat.");
      const images = imageInput(message);
      if (images.length && !imageInputAvailable)
        throw new Error(`${agentName} does not support images through this connection.`);
      if ((!text && !images.length) || !canSend || activeTurn.current || resolving.current || loadingHistory ||
          connection !== "ready" || socket?.readyState !== WebSocket.OPEN)
        throw new Error("Wait until the conversation is connected and ready to send.");
      let input, resolved;
      if (draft?.fields.length) {
        if (draft.text.trim() !== text) throw new Error("Your draft changed. Check the references before retrying.");
        resolving.current = controller;
        setFeedback("");
        setRun("preparing");
        resolved = await resolveDraft(draft.fields, controller.signal, readableReferences.current);
        if (controller.signal.aborted || socket !== socketRef.current || socket.readyState !== WebSocket.OPEN ||
            threadId !== (selectedRef.current || null))
          throw new Error("The connection changed. Review the draft and try again.");
        input = objectTurn(draft.text, draft.fields, resolved.references, objectView.current, referenceContext.current, resolved.readings);
      } else {
        input = { text };
      }
      const entry = { id: crypto.randomUUID(), role: "user",
        snapshot: input.references && {...resolved, page: pageContext?.asset_path},
        content: [
        ...(text ? [{ type: "text", text: input.text, textElements: input.textElements }] : []),
        ...images.map(image => ({ type: "image", image: image.url, filename: image.name })),
      ] };
      socket.send(JSON.stringify({ type: "send", threadId, ...input, images, pageContext, userId }));
      projection.current = null;
      activeTurn.current = input.mentions?.length ? "references" : "plain";
      setMessages(current => [...current, entry]);
      setFeedback("");
      interrupted.current = false;
      if (resolving.current === controller) resolving.current = null;
      setRun("waiting");
      try {
        await new Promise((resolve, reject) => { pendingSend.current = { resolve, reject }; });
      } catch (error) {
        setMessages(current => current.filter(item => item.id !== entry.id));
        projection.current = draft;
        if (selectedRef.current && threadId !== selectedRef.current) {
          // thread/start succeeded but turn/start failed. Its composer has
          // already replaced the one that submitted this message.
          setDraftTransfer({
            target: selectedRef.current,
            text: draft?.text ?? originalText,
            attachments: message.attachments ?? [],
          });
        }
        throw error;
      }
    } catch (error) {
      if (resolving.current === controller) setRun("");
      const reason = error.status === 409 ? "A reference changed. Remove it and select the passage again."
        : error.status === 403 || error.status === 404 ? "A reference is no longer available. Remove it to continue."
        : error.message;
      setFeedback(controller.signal.aborted ? "Not sent. Your draft was kept." : reason);
      throw new MessageNotSentError();
    } finally {
      if (resolving.current === controller) resolving.current = null;
    }
  }

  async function stop() {
    if (resolving.current) { resolving.current.abort(); return; }
    if (run === "stopping" || socketRef.current?.readyState !== WebSocket.OPEN) return;
    socketRef.current.send(JSON.stringify({ type: "stop" }));
    setRun("stopping");
  }

  const displayMessages=useMemo(()=>groupToolMessages(messages),[messages]);
  const runtime = useExternalStoreRuntime({
    messages:displayMessages,
    convertMessage: toThreadMessage,
    isLoading: loadingHistory,
    isRunning: Boolean(run),
    isDisabled: connection !== "ready" || !canSend || loadingHistory,
    onNew: send,
    onCancel: stop,
    adapters: {
      attachments:imageAdapter,
      threadList: {
        threadId: selected || undefined,
        threads: threads.map(({ id, title }) => ({ id, title, status: "regular" })),
        onSwitchToNewThread: () => selectChat(""),
        onSwitchToThread: selectChat,
      },
    },
  });

  // assistant-ui creates a new composer when its native thread ID changes.
  useEffect(() => {
    if (!draftTransfer || draftTransfer.target !== selected) return;
    setDraftTransfer(null);
    const composer = runtime.thread.composer;
    composer.setText(draftTransfer.text);
    for (const { file, name, type, contentType, content } of draftTransfer.attachments) {
      // A completed upload already contains the image. Reuse it without
      // creating a second, short-lived blob URL for the outgoing preview.
      const image = content?.length ? { name, type, contentType, content } : file;
      composer.addAttachment(image).catch(() => {
        setFeedback("Could not restore an image. Attach it again before sending.");
      });
    }
  }, [selected, runtime, draftTransfer]);

  const connectionLabel = {
    connecting: "Connecting",
    offline: "Local daemon offline",
    login: "Sign in required",
    ready: `${agentName} connected`,
  }[connection];

  const ready = connection === "ready";
  const sessionTitle = threads.find(({ id }) => id === selected)?.title
    || readableTitle(userText(messages.find(({ role }) => role === "user")?.content.find(({ type }) => type === "text")?.text ?? ""))
    || (loadingHistory ? "Loading conversation…" : historyProblem ? "Conversation unavailable" : selected ? "Conversation" : "New chat");
  const switchingDisabled = Boolean(run) || loadingHistory;
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ReferenceInspector readable={readableReferences}>
      <AgentSelectionContext.Provider value={{ agent, selectAgent, disabled: switchingDisabled, available: availableAgents }}>
      <PromptProjectionContext.Provider value={projection}>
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
              <Button type="button" size="icon" variant="default" className="chat-new-conversation" title="New chat" aria-label="New chat"
                disabled={switchingDisabled} />
            }>
              <PlusIcon className="size-5" strokeWidth={2.5} aria-hidden="true" />
            </ThreadListPrimitive.New>
          )}
          {closeAction}
        </div>
      </header>
      <CollapsibleContent className="chat-history-panel">
        <section className="chat-history" aria-label="Conversations" onWheel={browseAfterWheel}
          onClick={(event) => {
            if (!switchingDisabled && event.target.closest('[data-slot="aui_thread-list-item-trigger"]')) closeHistory(true);
          }}
          onFocusCapture={(event) => {
            const item = event.target.closest('[data-slot="aui_thread-list-item-trigger"]');
            if (item && item.getBoundingClientRect().bottom > switcherRef.current.getBoundingClientRect().bottom) expandHistoryForBrowsing();
          }}
          onScrollCapture={(event) => { if (event.target.scrollTop > 0) expandHistoryForBrowsing(); }}>
          {threads.length === 0 && listState === "loading" && !loadingHistory &&
            <p className="chat-help" role="status">Loading conversations…</p>}
          {threads.length === 0 && historyProblem && !loadingHistory &&
            <p className="chat-help">The selected conversation could not be loaded.</p>}
          {listState === "error" && !historyProblem && <p className="chat-help" role="alert">
            Could not load conversations. <Button variant="link" size="sm" onClick={refreshHistory}>Retry</Button>
          </p>}
          {threads.length === 0 && listState === "ready" && !selected && !run &&
            <p className="chat-help">No conversations yet.</p>}
          {switchingDisabled && <p className="chat-help" role="status">{run ? "Wait for the response to finish before switching." : "Loading conversation…"}</p>}
          <ThreadList disabled={switchingDisabled} showNew={false} />
        </section>
      </CollapsibleContent>
      </CollapsibleRoot>
      {!ready && <span className="sr-only" role="status">{connectionLabel}</span>}
      {ready ? (<>
        <div className="chat-thread">
          <Thread key={`${agent}:${selected}`} autoFocus={false} composerEnabled={canSend} components={threadComponents} />
          {!canSend && <div className="chat-reconnect-controls">
            <ComposerAgentSelector />
            <Button type="button" variant="outline" size="sm" onClick={() => setReconnect((value) => value + 1)}>Reconnect {agentName}</Button>
          </div>}
        </div>
      </>) : (
        <section className="chat-connect" aria-label={`Connect ${agentName}`}>
          {connection === "connecting" && <p className="chat-help">Checking for the local daemon…</p>}
          {connection === "offline" && (
            <>
              <h2>Connect {agentName}</h2>
              <p className="chat-help">Start the local agent, then allow this site to access your local network if the browser asks.</p>
              {setup}
            </>
          )}
          {connection === "login" && (
            <>
              <h2>Sign in to {agentName}</h2>
              {agent === 'codex' ? <p className="chat-help">Run <code>codex login</code> in your terminal, then reconnect.</p> : <Button type="button" variant="outline" size="sm" disabled={authenticating}
                onClick={() => { setAuthenticating(true); socketRef.current?.send(JSON.stringify({ type: 'authenticate' })); }}>
                {authenticating ? 'Waiting for sign-in…' : `Sign in to ${agentName}`}
              </Button>}
            </>
          )}
          {(connection === "offline" || connection === "login") && !authenticating && (
            <Button type="button" variant="outline" size="sm" onClick={() => {
              setFeedback("");
              setConnection("connecting");
              setReconnect((value) => value + 1);
            }}>Reconnect</Button>
          )}
          <div className="chat-connect-agent"><ComposerAgentSelector /></div>
        </section>
      )}
      {ready && historyProblem && !loadingHistory ? (
        <div className="chat-feedback" role="alert">
          {historyProblem} {feedback}
          <div className="flex gap-1">
            <Button variant="outline" size="sm" onClick={refreshHistory}>Retry</Button>
            <Button variant="ghost" size="sm" onClick={() => selectChat("")}>Start a new chat</Button>
          </div>
        </div>
      ) : (feedback || run && run !== "running") && (
        <p className="chat-feedback" role="status">{run === "stopping" ? "Stopping…" :
          feedback || (run === "preparing" ? "Checking references…" : `Waiting for ${agentName}…`)}</p>
      )}
      </LocalPathContext.Provider>
      </PromptProjectionContext.Provider>
      </AgentSelectionContext.Provider>
      </ReferenceInspector>
    </AssistantRuntimeProvider>
  );
}
