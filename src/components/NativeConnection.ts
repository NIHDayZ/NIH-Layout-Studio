export const NATIVE_ENDPOINT = "http://127.0.0.1:48762";

export type NativeServiceStatus = {
	sessionId?: string;
	nativeOnly?: boolean;
	status?: string;
	lastError?: string | null;
	frame?: { sequence?: number } | null;
};
export type NativeConnectionState = {
	phase: "disconnected" | "initializing" | "rendering" | "connected" | "error";
	message: string;
	epoch: number;
	sessionId: string | null;
	verifiedSequence: number | null;
};
export type NativeCaptureToken = { epoch: number; sessionId: string };

// One read-only, serial poller per editor, independent of source edits and captures.
export class NativeConnection {
	private state: NativeConnectionState = { phase: "initializing", message: "Checking native renderer service…", epoch: 0, sessionId: null, verifiedSequence: null };
	private published = this.state;
	private listeners = new Set<() => void>();
	private running = false;
	private generation = 0;
	private timer: ReturnType<typeof setTimeout> | undefined;
	private request: AbortController | null = null;
	private pending: Promise<void> | null = null;
	private service: NativeServiceStatus | null = null;
	private active: NativeCaptureToken | null = null;
	private captureError: string | null = null;

	constructor(private fetchStatus: typeof fetch = (...args) => fetch(...args), private interval = 2000, private timeout = 4000) {}
	getSnapshot = () => this.published;
	subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
	private publish(next: NativeConnectionState) {
		if (JSON.stringify(next) === JSON.stringify(this.published)) return;
		this.state = next;
		this.published = next;
		this.listeners.forEach(listener => listener());
	}
	private invalidate() {
		this.active = null;
		this.captureError = null;
		this.state = { ...this.state, epoch: this.state.epoch + 1, verifiedSequence: null };
	}
	private update() {
		const service = this.service;
		let phase: NativeConnectionState["phase"], message: string;
		if (!service) { phase = "disconnected"; message = "Native renderer disconnected. Start the service, then retry native capture."; }
		else if (this.active) { phase = "rendering"; message = "Rendering native framebuffer and geometry…"; }
		else if (this.captureError || service.status === "host-error") { phase = "error"; message = this.captureError || service.lastError || "Native renderer reported an error. Retry native capture."; }
		else if (service.status === "host-unverified") { phase = "initializing"; message = "Native service reachable; Enfusion host awaiting its first verified capture."; }
		else if (service.status === "rendering") { phase = "rendering"; message = "Native service is rendering…"; }
		else if (this.state.verifiedSequence === null) { phase = "initializing"; message = "Native service reachable; this viewport requires a verified native capture."; }
		else { phase = "connected"; message = `Native frame #${this.state.verifiedSequence} and matching geometry verified.`; }
		this.publish({ ...this.state, phase, message, sessionId: service?.sessionId ?? null });
	}
	start() {
		if (this.running) return;
		this.running = true;
		void this.check();
	}
	stop() {
		this.running = false;
		++this.generation;
		clearTimeout(this.timer);
		this.request?.abort();
		this.request = null;
		this.pending = null;
		this.active = null;
	}
	check(): Promise<void> {
		if (!this.running) return Promise.resolve();
		if (this.pending) return this.pending;
		clearTimeout(this.timer);
		const generation = this.generation;
		const controller = new AbortController();
		this.request = controller;
		const deadline = setTimeout(() => controller.abort(), this.timeout);
		controller.signal.addEventListener("abort", () => clearTimeout(deadline), { once: true });
		this.pending = (async () => {
			await Promise.resolve();
			try {
				const response = await this.fetchStatus(`${NATIVE_ENDPOINT}/status`, { cache: "no-store", signal: controller.signal });
				if (!response.ok) throw new Error(`Native status HTTP ${response.status}`);
				const service = await response.json() as NativeServiceStatus;
				if (service.nativeOnly !== true || typeof service.sessionId !== "string" || !service.sessionId || !["host-unverified", "rendering", "ready", "host-error"].includes(service.status || ""))
					throw new Error("Invalid native service status");
				if (!this.running || generation !== this.generation) return;
				if (controller.signal.aborted) throw new Error("Native status timed out");
				if (service.sessionId !== this.state.sessionId || (!this.active && this.state.verifiedSequence !== null && (
					service.status !== "ready" || service.frame?.sequence !== this.state.verifiedSequence))) this.invalidate();
				this.service = service;
				this.update();
			} catch {
				if (!this.running || generation !== this.generation) return;
				if (this.service) this.invalidate();
				this.service = null;
				this.update();
			} finally {
				clearTimeout(deadline);
				if (this.running && generation === this.generation) {
					this.pending = null;
					this.request = null;
					this.timer = setTimeout(() => { void this.check(); }, this.interval);
				}
			}
		})();
		return this.pending;
	}
	async checkFresh() {
		// A poll already in flight may describe the service before the downloads.
		await this.pending;
		await this.check();
	}
	beginCapture(): NativeCaptureToken | null {
		if (!this.running || !this.service?.sessionId) return null;
		const token = { epoch: this.state.epoch, sessionId: this.service.sessionId };
		this.active = token;
		this.captureError = null;
		this.update();
		return token;
	}
	isCurrent(token: NativeCaptureToken) {
		return this.running && token.epoch === this.state.epoch && token.sessionId === this.state.sessionId;
	}
	completeCapture(token: NativeCaptureToken, sequence: number) {
		if (!this.isCurrent(token) || this.active !== token || this.service?.status !== "ready" || this.service.frame?.sequence !== sequence) return false;
		this.active = null;
		this.state = { ...this.state, verifiedSequence: sequence };
		this.update();
		return true;
	}
	failCapture(token: NativeCaptureToken, message: string) {
		if (!this.isCurrent(token) || this.active !== token) return;
		this.active = null;
		this.captureError = message;
		this.state = { ...this.state, verifiedSequence: null };
		this.update();
	}
	cancelCapture(token: NativeCaptureToken) {
		if (this.active !== token) return;
		this.active = null;
		this.update();
	}
}
