import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { Camera, CameraOff, Check, Copy, Mic, MicOff, PhoneOff, ScanFace, Video, Volume2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { send } from "@/lib/api";
import { AuthGate } from "../auth/AuthGate";
import { InterviewCall, type CallStatus, type RoomSession } from "./call";

function MediaVideo({ stream, local, label }: { stream: MediaStream | null; local?: boolean; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const video = ref.current; if (!video) return;
    video.srcObject = stream; setBlocked(false);
    if (stream) void video.play().catch(() => setBlocked(true));
    return () => { video.srcObject = null; };
  }, [stream]);
  return <div className="video-tile" data-local={Boolean(local)}>
    <video ref={ref} autoPlay playsInline muted={local} aria-label={label} />
    {!stream && <div className="video-placeholder"><ScanFace size={48} aria-hidden="true" /><p>{local ? "Check your camera and microphone" : "The other participant will appear here"}</p></div>}
    <span className="video-tile-label">{label}</span>
    {blocked && <Button className="video-play" variant="secondary" onClick={() => { void ref.current?.play().then(() => setBlocked(false)).catch(() => {}); }}><Volume2 data-icon="inline-start" />Enable {local ? "preview" : "sound"}</Button>}
  </div>;
}
export function VideoEntry() {
  const invite = useRef(new URLSearchParams(window.location.hash.slice(1)).get("invite"));
  return invite.current ? <VideoInterview invite={invite.current} /> : <AuthGate>{() => <VideoInterview />}</AuthGate>;
}
function VideoInterview({ invite }: { invite?: string }) {
  const { id } = useParams();
  const [session, setSession] = useState<RoomSession>();
  const [failure, setFailure] = useState(""); const [deviceNote, setDeviceNote] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [local, setLocal] = useState<MediaStream | null>(null); const [remote, setRemote] = useState<MediaStream | null>(null);
  const [status, setStatus] = useState<CallStatus>("Waiting for the other participant");
  const [quality, setQuality] = useState(""); const [joined, setJoined] = useState(false);
  const [busy, setBusy] = useState(false); const [mic, setMic] = useState(true); const [camera, setCamera] = useState(true);
  const [copied, setCopied] = useState(false);
  const media = useRef<MediaStream | null>(null); const call = useRef<InterviewCall | null>(null);
  const mounted = useRef(true); const preparing = useRef(false);
  useEffect(() => {
    document.title = "Video interview · ATS Workspace";
    const meta = document.createElement("meta"); meta.name = "referrer"; meta.content = "no-referrer";
    document.head.append(meta); return () => meta.remove();
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; call.current?.stop(); media.current?.getTracks().forEach(track => track.stop()); };
  }, []);
  useEffect(() => {
    let cancelled = false; setSession(undefined); setFailure("");
    void send<RoomSession>(invite ? `/api/video/${id}/session` : `/api/interviews/${id}/host-session`, "POST", invite ? { token: invite } : {}).then(result => {
      if (!cancelled) setSession(result);
    }).catch(error => { if (!cancelled) setFailure(error.message); });
    return () => { cancelled = true; };
  }, [id, invite, attempt]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (joined) event.preventDefault(); };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [joined]);
  async function preview(audioOnly = false) {
    if (preparing.current) return;
    preparing.current = true; setBusy(true); setFailure(""); setDeviceNote("");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) throw new Error("Video calls require a supported browser over HTTPS. Try Chrome, Edge or Safari.");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: audioOnly ? false : { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } } });
      if (!mounted.current) { stream.getTracks().forEach(track => track.stop()); return; }
      media.current?.getTracks().forEach(track => track.stop());
      media.current = stream; setLocal(stream); setMic(true); setCamera(!audioOnly);
      if (audioOnly) setDeviceNote("You will join with audio only.");
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      setFailure(name === "NotAllowedError" ? "Allow camera and microphone access in your browser, then try again. You can also try audio only."
        : name === "NotFoundError" ? "No camera or microphone was found. Check your devices, or try audio only."
        : name === "NotReadableError" ? "Your camera or microphone may be in use by another app. Close that app and try again."
        : error instanceof Error ? error.message : "Unable to access your devices.");
    } finally { preparing.current = false; if (mounted.current) setBusy(false); }
  }
  function join() {
    if (!session || !media.current || joined) return;
    setFailure(""); setStatus("Connecting…"); setJoined(true); call.current?.stop();
    call.current = new InterviewCall(session, media.current, { status: setStatus, remote: setRemote, error: setFailure, quality: setQuality }); call.current.start();
  }
  function leave() {
    call.current?.stop(); call.current = null;
    media.current?.getTracks().forEach(track => track.stop()); media.current = null;
    setLocal(null); setRemote(null); setJoined(false); setStatus("Ended"); setQuality(""); setFailure(""); setAttempt(value => value + 1);
  }
  function toggle(kind: "audio" | "video") {
    const tracks = media.current?.getTracks().filter(track => track.kind === kind) ?? [];
    const enabled = kind === "audio" ? !mic : !camera;
    tracks.forEach(track => { track.enabled = enabled; });
    if (kind === "audio") setMic(enabled); else setCamera(enabled);
  }
  async function copyInvite() {
    if (!session?.invite) return;
    try { await navigator.clipboard.writeText(`${window.location.origin}/recruitment/interviews/${session.id}#invite=${session.invite}`); setCopied(true); setTimeout(() => setCopied(false), 2500); }
    catch { setFailure("Could not copy the invitation. Select and copy the invitation link below."); }
  }
  const other = session?.role === "candidate" ? session.interviewer || "Interviewer" : "Candidate";
  return <main className="video-page">
    <header className="video-page-header"><a href="/recruitment/talent" className="workspace-brand"><span className="brand-mark"><Video size={21} aria-hidden="true" /></span><span className="brand-text"><strong>ATS Workspace</strong><small>Video interview</small></span></a><Badge variant="secondary">{session?.role === "candidate" ? "Candidate" : "Interviewer"}</Badge></header>
    {!session ? <Card className="video-entry"><CardHeader><CardTitle><h1>Video interview</h1></CardTitle><CardDescription>{failure ? "Unable to open this interview" : "Preparing your interview…"}</CardDescription></CardHeader><CardContent>{failure && <p className="workflow-error" role="alert">{failure}</p>}</CardContent>{failure && <CardFooter><Button onClick={() => setAttempt(value => value + 1)}>Try again</Button></CardFooter>}</Card> : <>
      <div className="video-heading"><div><h1>{session.title === "Interview arrangement" ? "Video interview" : session.title}</h1><p className="workflow-muted">{new Date(session.scheduledAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })} · {session.interviewer}</p></div>{session.invite && <Button variant="outline" onClick={() => void copyInvite()}>{copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}{copied ? "Copied" : "Copy candidate invitation"}</Button>}</div>
      <div className="video-room" data-joined={joined}>
        <section className="video-stage" aria-label="Interview video">{joined && <MediaVideo stream={remote} label={other} />}<div className="video-self" data-camera={camera}><MediaVideo stream={local} local label="You" />{local && !camera && <span className="video-camera-off"><CameraOff size={32} aria-hidden="true" />Camera off</span>}</div></section>
        {!joined && <Card className="video-preflight"><CardHeader><CardTitle><h2>{status === "Ended" ? "You left the interview" : "Ready for your interview?"}</h2></CardTitle><CardDescription>Check your camera and microphone before joining. The other participant cannot see or hear you yet.</CardDescription></CardHeader><CardContent className="workflow-form">
          {local ? <p role="status">{deviceNote || "Your camera and microphone are ready."}</p> : <><Button disabled={busy} onClick={() => void preview()}><Camera data-icon="inline-start" />{busy ? "Checking devices…" : "Check camera & microphone"}</Button><Button disabled={busy} variant="outline" onClick={() => void preview(true)}><Mic data-icon="inline-start" />Use audio only</Button></>}
          {local && <div className="workflow-actions"><Button variant="outline" aria-pressed={!mic} onClick={() => toggle("audio")}>{mic ? <Mic data-icon="inline-start" /> : <MicOff data-icon="inline-start" />}{mic ? "Mute" : "Unmute"}</Button><Button variant="outline" disabled={!local.getVideoTracks().length} aria-pressed={!camera} onClick={() => toggle("video")}>{camera ? <Camera data-icon="inline-start" /> : <CameraOff data-icon="inline-start" />}{camera ? "Turn camera off" : "Turn camera on"}</Button></div>}
          <p className="workflow-muted">Use headphones for clearer audio. This interview is not being recorded.</p>
          {!session.relayAvailable && <p className="workflow-muted">Network compatibility is limited in this preview. If the call cannot connect, try another network.</p>}
          {session.invite && <details className="video-invitation"><summary>Candidate invitation link</summary><p className="workflow-muted">Anyone with this link can join as the candidate. Share it only with your candidate.</p><Input aria-label="Candidate invitation link" readOnly value={`${window.location.origin}/recruitment/interviews/${session.id}#invite=${session.invite}`} onFocus={event => event.target.select()} /></details>}
        </CardContent><CardFooter><Button disabled={!local || busy} onClick={join}><Video data-icon="inline-start" />{status === "Ended" ? "Rejoin interview" : "Join interview"}</Button></CardFooter></Card>}
      </div>
      {failure && <p className="workflow-error video-notice" role="alert">{failure}</p>}
      {joined && <footer className="video-controls"><div className="video-connection" role="status"><Badge variant={status === "Connected" ? "default" : "secondary"}>{status}</Badge>{quality && <span>{quality}</span>}</div><div className="workflow-actions"><Button size="lg" variant="outline" aria-pressed={!mic} onClick={() => toggle("audio")}>{mic ? <Mic data-icon="inline-start" /> : <MicOff data-icon="inline-start" />}{mic ? "Mute" : "Unmute"}</Button><Button size="lg" variant="outline" disabled={!local?.getVideoTracks().length} aria-pressed={!camera} onClick={() => toggle("video")}>{camera ? <Camera data-icon="inline-start" /> : <CameraOff data-icon="inline-start" />}{camera ? "Camera off" : "Camera on"}</Button><Button size="lg" variant="destructive" onClick={leave}><PhoneOff data-icon="inline-start" />Leave</Button></div></footer>}
    </>}
  </main>;
}
