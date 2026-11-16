export type RoomSession = {
  id: string; title: string; interviewer: string; scheduledAt: number;
  role: "interviewer" | "candidate"; signalToken: string; iceServers: RTCIceServer[]; relayAvailable: boolean; invite?: string;
};
export type CallStatus = "Connecting…" | "Waiting for the other participant" | "Connected" | "Reconnecting…" | "Ended";
type CallEvents = {
  status: (status: CallStatus) => void; remote: (stream: MediaStream | null) => void;
  error: (message: string) => void; quality: (quality: string) => void;
};

/** The socket carries connection messages. Audio and video stay in WebRTC. */
export class InterviewCall {
  private clientId = crypto.randomUUID();
  private socket?: WebSocket;
  private peer?: RTCPeerConnection;
  private stopped = false;
  private retry?: ReturnType<typeof setTimeout>;
  private iceRetry?: ReturnType<typeof setTimeout>;
  private statsTimer?: ReturnType<typeof setInterval>;
  private attempts = 0;
  private iceAttempts = 0;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private queue = Promise.resolve();
  private previousStats?: { lost: number; received: number };
  constructor(private session: RoomSession, private local: MediaStream, private events: CallEvents) {}
  start() { this.connect(); }
  stop() {
    this.stopped = true;
    clearTimeout(this.retry); clearTimeout(this.iceRetry); clearInterval(this.statsTimer);
    this.socket?.close(); this.closePeer();
  }
  private send(message: object) {
    if (this.socket?.readyState !== WebSocket.OPEN) throw new Error("Connection is recovering. Please wait.");
    this.socket.send(JSON.stringify(message));
  }
  private connect() {
    if (this.stopped) return;
    const url = new URL(`/api/video/${this.session.id}/signal`, window.location.origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = this.socket = new WebSocket(url);
    socket.onopen = () => {
      this.attempts = 0;
      this.send({ type: "authenticate", token: this.session.signalToken, clientId: this.clientId });
      this.events.status(this.peer?.connectionState === "connected" ? "Connected" : "Waiting for the other participant");
    };
    socket.onmessage = event => {
      this.queue = this.queue.then(async () => {
        if (this.stopped || socket !== this.socket) return;
        await this.receive(JSON.parse(event.data));
      }).catch(error => {
        if (!this.stopped) this.events.error(error instanceof Error ? error.message : "Unable to connect. Leave and rejoin the interview.");
      });
    };
    socket.onclose = () => {
      if (this.stopped || socket !== this.socket) return;
      this.events.status("Reconnecting…");
      this.retry = setTimeout(() => this.connect(), Math.min(8000, 700 * 2 ** this.attempts++));
    };
  }
  private closePeer() {
    clearTimeout(this.iceRetry); clearInterval(this.statsTimer);
    if (this.peer) {
      this.peer.onconnectionstatechange = null; this.peer.onicecandidate = null;
      this.peer.close(); this.peer = undefined;
    }
    this.pendingCandidates = []; this.previousStats = undefined; this.iceAttempts = 0;
    this.events.remote(null); this.events.quality("");
  }
  private ensurePeer() {
    if (this.peer) return this.peer;
    const peer = this.peer = new RTCPeerConnection({ iceServers: this.session.iceServers, iceCandidatePoolSize: 2 });
    this.local.getTracks().forEach(track => peer.addTrack(track, this.local));
    peer.onicecandidate = ({ candidate }) => {
      if (candidate && this.socket?.readyState === WebSocket.OPEN) this.send({ type: "candidate", candidate: candidate.toJSON() });
    };
    peer.ontrack = event => { if (event.streams[0]) this.events.remote(event.streams[0]); };
    peer.onconnectionstatechange = () => {
      if (this.stopped || peer !== this.peer) return;
      if (peer.connectionState === "connected") {
        clearTimeout(this.iceRetry); this.iceAttempts = 0;
        this.events.status("Connected"); this.events.error("");
      } else if (peer.connectionState === "failed" || peer.connectionState === "disconnected") {
        this.events.status("Reconnecting…"); clearTimeout(this.iceRetry);
        this.iceRetry = setTimeout(() => this.restart(), peer.connectionState === "failed" ? 500 : 3500);
      }
    };
    for (const sender of peer.getSenders()) {
      if (sender.track?.kind !== "video") continue;
      const parameters = sender.getParameters();
      if (parameters.encodings?.length) {
        parameters.encodings[0].maxBitrate = 1_200_000;
        parameters.degradationPreference = "maintain-framerate";
        void sender.setParameters(parameters).catch(() => {});
      }
    }
    this.statsTimer = setInterval(() => { void this.measure(peer).catch(() => {}); }, 5000);
    return peer;
  }
  private async offer(restart = false) {
    const peer = this.ensurePeer();
    if (peer.signalingState !== "stable") return;
    await peer.setLocalDescription(await peer.createOffer({ iceRestart: restart }));
    if (!this.stopped && peer === this.peer) this.send({ type: "description", description: peer.localDescription });
  }
  private restart() {
    if (this.stopped || !this.peer) return;
    if (++this.iceAttempts > 4) { this.events.error("The connection could not recover. Leave and rejoin, or try another network."); return; }
    this.queue = this.queue.then(async () => {
      if (this.session.role === "interviewer") await this.offer(true);
      else this.send({ type: "restart" });
    }).catch(() => {});
    this.iceRetry = setTimeout(() => this.restart(), 10000);
  }
  private async receive(message: { type: string; description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit; message?: string }) {
    if (message.type === "error") {
      this.stop(); this.local.getTracks().forEach(track => track.stop());
      this.events.status("Ended"); this.events.error(message.message ?? "Unable to enter this interview."); return;
    }
    if (message.type === "peer-left") { this.closePeer(); this.events.status("Waiting for the other participant"); return; }
    if (message.type === "peer-ready") {
      this.events.status(this.peer?.connectionState === "connected" ? "Connected" : "Connecting…"); this.ensurePeer();
      if (this.session.role === "interviewer") await this.offer(true);
    } else if (message.type === "restart" && this.session.role === "interviewer") {
      await this.offer(true);
    } else if (message.type === "description" && message.description) {
      const peer = this.ensurePeer();
      if (message.description.type === "offer" && this.session.role !== "candidate") return;
      if (message.description.type === "answer" && peer.signalingState !== "have-local-offer") return;
      await peer.setRemoteDescription(message.description);
      for (const candidate of this.pendingCandidates.splice(0)) await peer.addIceCandidate(candidate);
      if (message.description.type === "offer") {
        await peer.setLocalDescription(await peer.createAnswer());
        this.send({ type: "description", description: peer.localDescription });
      }
    } else if (message.type === "candidate" && message.candidate) {
      const peer = this.ensurePeer();
      if (peer.remoteDescription) await peer.addIceCandidate(message.candidate);
      else if (this.pendingCandidates.length < 100) this.pendingCandidates.push(message.candidate);
    }
  }
  private async measure(peer: RTCPeerConnection) {
    if (peer.connectionState !== "connected") return;
    const stats = await peer.getStats(); let lost = 0, received = 0, rtt = 0;
    stats.forEach(report => {
      if (report.type === "inbound-rtp" && (report.kind === "audio" || report.mediaType === "audio")) { lost += report.packetsLost ?? 0; received += report.packetsReceived ?? 0; }
      if (report.type === "candidate-pair" && report.state === "succeeded" && report.nominated) rtt = Math.max(rtt, report.currentRoundTripTime ?? 0);
    });
    const before = this.previousStats; this.previousStats = { lost, received };
    const dropped = before ? Math.max(0, lost - before.lost) : 0;
    const packets = before ? Math.max(0, received - before.received) + dropped : 0;
    const weak = rtt > .5 || packets > 0 && dropped / packets > .05;
    this.events.quality(weak ? "Unstable network · keeping audio first" : "");
    if (weak) for (const sender of peer.getSenders()) {
      if (sender.track?.kind !== "video") continue;
      const parameters = sender.getParameters();
      if (parameters.encodings?.length && (parameters.encodings[0].maxBitrate ?? Infinity) > 400_000) {
        parameters.encodings[0].maxBitrate = 400_000; await sender.setParameters(parameters).catch(() => {});
      }
    }
  }
}
