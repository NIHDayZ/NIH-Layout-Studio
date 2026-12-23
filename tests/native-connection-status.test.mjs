import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { Mount, Elements } from "./helpers/native-viewport-harness.mjs";

buildSync({ entryPoints: ["src/components/NativeConnection.ts"], bundle: true, platform: "node", format: "esm", outfile: ".geometry-engine-test-build/NativeConnection.js" });
buildSync({ entryPoints: ["src/components/NativeEnfusionViewport.tsx"], bundle: true, platform: "node", format: "esm", alias: { react: "./tests/helpers/native-viewport-harness.mjs", "react/jsx-runtime": "./tests/helpers/native-viewport-harness.mjs" }, outfile: ".geometry-engine-test-build/NativeViewportLifecycle.js" });
const { NativeConnection } = await import("../.geometry-engine-test-build/NativeConnection.js");
const { NativeEnfusionViewport, SnapRect } = await import("../.geometry-engine-test-build/NativeViewportLifecycle.js");

const Status = (status = "host-unverified", sessionId = "session-a", sequence = 1) => ({ nativeOnly: true, sessionId, status, frame: status === "ready" ? { sequence } : null });
const Json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const Deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
async function Drain(runner) { for (let i = 0; i < 100; ++i) { await Promise.resolve(); if (i % 10 === 0) await setImmediate(); runner?.flush(); } }

async function Monitor(t, initial = Status(), interval = 2000) {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const server = { status: initial, calls: [] };
	const connection = new NativeConnection(async (url, options) => {
		server.calls.push({ url, options });
		if (server.status instanceof Error) throw server.status;
		return Json(server.status);
	}, interval);
	connection.start();
	await connection.check();
	t.after(() => connection.stop());
	return { connection, server };
}

test("startup unavailable is disconnected; monitoring is read-only and never renders", async t => {
	const { connection, server } = await Monitor(t, new TypeError("Failed to fetch"));
	assert.equal(connection.getSnapshot().phase, "disconnected");
	assert.equal(connection.beginCapture(), null);
	t.mock.timers.tick(2000); await Drain();
	assert.equal(server.calls.length, 2);
	assert.ok(server.calls.every(({ url, options }) => url === "http://127.0.0.1:48762/status" && !options.method && options.signal && options.cache === "no-store"));
});

test("reachable host-unverified is initializing; service ready alone does not verify local geometry", async t => {
	const { connection, server } = await Monitor(t);
	assert.equal(connection.getSnapshot().phase, "initializing");
	server.status = Status("ready"); await connection.check();
	assert.equal(connection.getSnapshot().phase, "initializing");
	assert.equal(connection.getSnapshot().verifiedSequence, null);
});

test("rendering remains rendering through polls until frame and geometry completion", async t => {
	const { connection, server } = await Monitor(t);
	const token = connection.beginCapture();
	assert.equal(connection.getSnapshot().phase, "rendering");
	await connection.check();
	assert.equal(connection.getSnapshot().phase, "rendering");
	assert.equal(connection.completeCapture(token, 1), false);
	server.status = Status("ready"); await connection.checkFresh();
	assert.equal(connection.completeCapture(token, 1), true);
	assert.equal(connection.getSnapshot().phase, "connected");
	assert.equal(connection.getSnapshot().verifiedSequence, 1);
	assert.match(connection.getSnapshot().message, /matching geometry verified/);
	const snapshot = connection.getSnapshot();
	await connection.check();
	assert.equal(connection.getSnapshot(), snapshot, "unchanged status retains snapshot identity");
});

test("disconnect and restart invalidate old capture tokens, even when sequence is reused", async t => {
	const { connection, server } = await Monitor(t, Status("ready"));
	const token = connection.beginCapture();
	assert.ok(connection.completeCapture(token, 1));
	server.status = new Error("offline"); await connection.check();
	assert.equal(connection.getSnapshot().phase, "disconnected");
	assert.equal(connection.getSnapshot().verifiedSequence, null);
	server.status = Status("ready", "session-b"); await connection.check();
	assert.equal(connection.getSnapshot().phase, "initializing");
	assert.equal(connection.isCurrent(token), false);
	assert.equal(connection.completeCapture(token, 1), false);
	const retry = connection.beginCapture();
	assert.ok(connection.completeCapture(retry, 1));
	assert.equal(connection.getSnapshot().phase, "connected");
});

test("session change without observed outage and external frame replacement invalidate geometry", async t => {
	const { connection, server } = await Monitor(t, Status("ready"));
	const old = connection.beginCapture(); connection.completeCapture(old, 1);
	server.status = Status("ready", "session-b"); await connection.check();
	assert.equal(connection.isCurrent(old), false);
	assert.equal(connection.getSnapshot().phase, "initializing");
	const next = connection.beginCapture(); connection.completeCapture(next, 1);
	server.status = Status("ready", "session-b", 2); await connection.check();
	assert.equal(connection.isCurrent(next), false);
	assert.equal(connection.getSnapshot().verifiedSequence, null);
	assert.equal(connection.getSnapshot().phase, "initializing");
});

test("failed capture remains error while service is reachable, until an explicit capture", async t => {
	const { connection } = await Monitor(t);
	const token = connection.beginCapture();
	connection.failCapture(token, "Layout rejected by native host");
	await connection.check();
	assert.equal(connection.getSnapshot().phase, "error");
	assert.match(connection.getSnapshot().message, /Layout rejected/);
	connection.beginCapture();
	assert.equal(connection.getSnapshot().phase, "rendering");
});

test("host error is an error, not a disconnection", async t => {
	const { connection } = await Monitor(t, { ...Status("host-error"), lastError: "Native capture failed" });
	assert.equal(connection.getSnapshot().phase, "error");
	assert.equal(connection.getSnapshot().message, "Native capture failed");
});

test("polls never overlap; stop aborts requests and suppresses late updates and timers", async t => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const deferred = Deferred(); let calls = 0, signal, updates = 0;
	const connection = new NativeConnection(async (_url, options) => { ++calls; signal = options.signal; return deferred.promise; }, 10);
	connection.subscribe(() => ++updates);
	connection.start(); connection.start();
	const pending = connection.check();
	assert.equal(pending, connection.check());
	await Drain(); t.mock.timers.tick(100); await Drain();
	assert.equal(calls, 1);
	connection.stop();
	assert.ok(signal.aborted);
	deferred.resolve(Json(Status("ready"))); await pending;
	t.mock.timers.tick(10000); await Drain();
	assert.equal(calls, 1); assert.equal(updates, 0);
});

test("StrictMode stop/start ignores the previous generation and keeps one polling chain", async t => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const old = Deferred(); let calls = 0;
	const connection = new NativeConnection(async () => ++calls === 1 ? old.promise : Json(Status("ready", "new-session")), 10);
	t.after(() => connection.stop());
	connection.start(); await Drain(); connection.stop(); connection.start(); await connection.check();
	old.resolve(Json(Status("ready", "old-session"))); await Drain();
	assert.equal(connection.getSnapshot().sessionId, "new-session");
	t.mock.timers.tick(10); await Drain(); assert.equal(calls, 3);
});

test("hung status requests time out and allow the next nonoverlapping poll", async t => {
	t.mock.timers.enable({ apis: ["setTimeout"] }); let calls = 0;
	const connection = new NativeConnection(async (_url, { signal }) => {
		if (++calls > 1) return Json(Status());
		return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("timeout"))));
	}, 10, 20);
	t.after(() => connection.stop()); connection.start(); await Drain();
	t.mock.timers.tick(20); await Drain(); assert.equal(connection.getSnapshot().phase, "disconnected");
	t.mock.timers.tick(10); await Drain(); assert.equal(connection.getSnapshot().phase, "initializing");
});

function Bmp() {
	const bytes = new Uint8Array(54), view = new DataView(bytes.buffer);
	view.setUint16(0, 0x4d42, true); view.setInt32(18, 320, true); view.setInt32(22, 200, true);
	return new Blob([bytes]);
}
async function Viewport(t, initial = Status()) {
	const { connection, server } = await Monitor(t, initial);
	const originalFetch = globalThis.fetch, originalWindow = globalThis.window;
	globalThis.window = { setTimeout, clearTimeout };
	const child = { id: "child", name: "Child", type: "PanelWidgetClass", properties: [], children: [] };
	const roots = [{ id: "root", name: "Root", type: "FrameWidgetClass", properties: [], children: [child] }];
	const props = { connection, source: "FrameWidgetClass Root { }\r\n", width: 320, height: 200, roots, selected: child, resourceNamespaces: ["TestResources"], onSelect: () => {}, onGeometryChange: (_node, _parent, rect) => { ++server.edits; server.edited = rect; }, onGeometryPreview: (_node, _parent, rect) => `live ${rect.x},${rect.y}` };
	server.posts = 0; server.edits = 0; server.geometryHash = "hash-a";
	globalThis.fetch = async (url, options) => {
		server.calls.push({ url, options });
		if (url.endsWith("/resources/sync")) { ++server.posts; return Json({ nativeOnly: true }); }
		if (url.endsWith("/render")) {
			++server.posts;
			if (server.renderGate) await server.renderGate.promise;
			if (server.renderError) return Json({ ...Status("host-error"), error: "Native render rejected" }, 502);
			server.status = Status("ready", server.status.sessionId);
			return Json({ ...server.status, frame: { sequence: 1, width: 320, height: 200, url: "/frame/1.bmp", sha256: "hash-a" } });
		}
		if (url.endsWith(".bmp")) return new Response(Bmp());
		if (url.includes("/geometry/")) {
			if (server.restartDuringGeometry) server.status = Status("ready", "session-b");
			return Json({ sequence: 1, sha256: server.geometryHash, nodes: [{ path: "0", name: "Root", x: 0, y: 0, width: 320, height: 200 }, { path: "0.0", name: "Child", x: 10, y: 10, width: 20, height: 20 }] });
		}
		throw new Error(`Unexpected request: ${url}`);
	};
	const runner = Mount(NativeEnfusionViewport, props);
	t.after(() => { runner.unmount(); globalThis.fetch = originalFetch; globalThis.window = originalWindow; });
	const capture = async () => { t.mock.timers.tick(550); await Drain(runner); };
	return { connection, server, runner, props, capture };
}
const Images = runner => Elements(runner.tree, element => element.type === "img");
const Retry = runner => Elements(runner.tree, element => element.type === "button" && element.props.children === "Retry native capture")[0];
const Handles = runner => Elements(runner.tree, element => element.props?.["data-native-resize-handle"]);

test("Studio first connects to a service holding a frame: initializing until this viewport completes a verified capture", async t => {
	const { connection, server, runner, capture } = await Viewport(t, Status("ready", "existing-session", 42));
	assert.equal(connection.getSnapshot().phase, "initializing");
	assert.equal(connection.getSnapshot().verifiedSequence, null);
	assert.match(connection.getSnapshot().message, /this viewport requires a verified native capture/);
	assert.equal(Images(runner).length, 0);
	assert.equal(Handles(runner).length, 0);
	assert.equal(server.posts, 0);
	await connection.check(); runner.flush();
	assert.equal(connection.getSnapshot().phase, "initializing", "polling the existing service frame does not verify this viewport");
	server.renderGate = Deferred(); await capture();
	assert.equal(connection.getSnapshot().phase, "rendering");
	assert.equal(connection.getSnapshot().verifiedSequence, null);
	server.renderGate.resolve(); await Drain(runner);
	assert.equal(connection.getSnapshot().phase, "connected");
	assert.equal(connection.getSnapshot().sessionId, "existing-session");
	assert.equal(connection.getSnapshot().verifiedSequence, 1);
	assert.equal(Images(runner).length, 1);
	assert.equal(Handles(runner).length, 8);
});

test("viewport startup offline offers retry; coming online alone does not submit a capture", async t => {
	const { connection, server, runner, capture } = await Viewport(t, new TypeError("Failed to fetch"));
	await capture();
	assert.equal(server.posts, 0); assert.equal(Images(runner).length, 0); assert.ok(Retry(runner));
	server.status = Status(); await connection.check(); runner.flush();
	t.mock.timers.tick(3000); await Drain(runner);
	assert.equal(connection.getSnapshot().phase, "initializing"); assert.equal(server.posts, 0);
	Retry(runner).props.onClick({ stopPropagation() {} }); runner.flush(); await capture();
	assert.equal(connection.getSnapshot().verifiedSequence, 1);
});

test("viewport verifies native frame and geometry; disconnect preserves image and blocks stale drag edits; retry reconnects without altering source or resources", async t => {
	const { connection, server, runner, props, capture } = await Viewport(t);
	const before = JSON.stringify({ source: props.source, roots: props.roots, selected: props.selected, resources: props.resourceNamespaces });
	await capture();
	assert.equal(connection.getSnapshot().verifiedSequence, 1); assert.equal(Handles(runner).length, 8);
	const url = Images(runner)[0].props.src;
	const target = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 200 }), setPointerCapture() {}, hasPointerCapture: () => false };
	const event = { button: 0, pointerId: 1, clientX: 15, clientY: 15, target: { closest: () => null }, currentTarget: target, preventDefault() {} };
	runner.tree.props.onPointerDown(event); runner.flush();
	server.status = new Error("offline"); await connection.check(); runner.flush();
	runner.tree.props.onPointerUp({ ...event, clientX: 80 }); runner.flush();
	assert.equal(server.edits, 0); assert.equal(Handles(runner).length, 0);
	assert.equal(Images(runner)[0].props.src, url); assert.ok(Retry(runner));
	const posts = server.posts;
	server.status = Status("host-unverified", "session-b"); await connection.check(); runner.flush();
	t.mock.timers.tick(6000); await Drain(runner); assert.equal(server.posts, posts, "reconnection never auto-renders");
	Retry(runner).props.onClick({ stopPropagation() {} }); runner.flush(); await capture();
	assert.equal(connection.getSnapshot().sessionId, "session-b"); assert.equal(connection.getSnapshot().verifiedSequence, 1);
	assert.equal(Handles(runner).length, 8);
	assert.equal(JSON.stringify({ source: props.source, roots: props.roots, selected: props.selected, resources: props.resourceNamespaces }), before);
});

test("viewport reports rendering, then rejects mismatched geometry with a manual retry", async t => {
	const { connection, server, runner, capture } = await Viewport(t);
	server.renderGate = Deferred(); await capture();
	assert.equal(connection.getSnapshot().phase, "rendering");
	server.geometryHash = "wrong-hash"; server.renderGate.resolve(); await Drain(runner);
	assert.equal(connection.getSnapshot().phase, "error"); assert.equal(Handles(runner).length, 0);
	assert.equal(Images(runner).length, 1); assert.ok(Retry(runner));
});

test("restart between frame and geometry downloads cannot validate previous-session geometry", async t => {
	const { connection, server, runner, capture } = await Viewport(t);
	server.restartDuringGeometry = true; await capture();
	assert.equal(connection.getSnapshot().sessionId, "session-b");
	assert.equal(connection.getSnapshot().verifiedSequence, null);
	assert.equal(Handles(runner).length, 0); assert.ok(Retry(runner));
});

test("failed render with service reachable remains an error and never auto retries", async t => {
	const { connection, server, runner, capture } = await Viewport(t);
	server.renderError = true; await capture();
	assert.equal(connection.getSnapshot().phase, "error"); assert.ok(Retry(runner));
	const posts = server.posts; t.mock.timers.tick(10000); await Drain(runner);
	assert.equal(server.posts, posts); assert.equal(connection.getSnapshot().phase, "error");
});

test("ordinary edits preserve connection status during debounce; unmount aborts capture with no late state updates", async t => {
	const { connection, server, runner, capture } = await Viewport(t);
	await capture(); const snapshot = connection.getSnapshot();
	runner.props = { ...runner.props, source: runner.props.source + "\n" }; runner.dirty = true; runner.flush();
	assert.equal(connection.getSnapshot(), snapshot); assert.equal(Handles(runner).length, 0);
	server.renderGate = Deferred(); await capture();
	const renderRequest = server.calls.filter(call => call.url.endsWith("/render")).at(-1);
	runner.unmount(); connection.stop();
	assert.ok(renderRequest.options.signal.aborted);
	server.renderGate.resolve(); await Drain();
	assert.equal(runner.lateUpdates, 0);
	// Avoid running effect cleanups twice in the registered test cleanup.
	runner.unmount = () => {};
});

test("editing during a render preserves the serial capture queue and never accepts obsolete geometry", async t => {
	const { connection, server, runner, capture } = await Viewport(t);
	server.renderGate = Deferred(); await capture();
	const first = server.calls.find(call => call.url.endsWith("/render"));
	runner.props = { ...runner.props, source: runner.props.source + "// edit\n" }; runner.dirty = true; runner.flush();
	await capture();
	assert.equal(server.calls.filter(call => call.url.endsWith("/render")).length, 1);
	assert.equal(first.options.signal.aborted, false, "source changes wait for native work to finish");
	assert.equal(Handles(runner).length, 0);
	server.renderGate.resolve(); await Drain(runner);
	assert.equal(server.calls.filter(call => call.url.endsWith("/render")).length, 2);
	assert.equal(connection.getSnapshot().verifiedSequence, 1);
	assert.equal(Handles(runner).length, 8);
});

test("unmount aborts an obsolete render still running after a source edit", async t => {
	const { connection, server, runner, capture } = await Viewport(t);
	server.renderGate = Deferred(); await capture();
	const request = server.calls.find(call => call.url.endsWith("/render"));
	runner.props = { ...runner.props, source: runner.props.source + "// edit\n" }; runner.dirty = true; runner.flush();
	assert.equal(connection.getSnapshot().phase, "rendering", "source edits do not reset a running capture's status");
	runner.unmount(); connection.stop();
	assert.ok(request.options.signal.aborted);
	server.renderGate.resolve(); await Drain(); assert.equal(runner.lateUpdates, 0);
	runner.unmount = () => {};
});

const Rendered = server => server.calls.filter(call => call.url.endsWith("/render")).map(call => JSON.parse(call.options.body).source);
const Pointer = (clientX, clientY) => ({ button: 0, pointerId: 1, clientX, clientY, target: { closest: () => null }, preventDefault() {},
	currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 200 }), setPointerCapture() {}, hasPointerCapture: () => false } });

test("dragging renders the newest position after each frame, then commits once and keeps the selection box", async t => {
	const { connection, server, runner, props, capture } = await Viewport(t);
	await capture();
	server.renderGate = Deferred();
	runner.tree.props.onPointerDown(Pointer(15, 15)); runner.flush();
	for (const x of [16, 20, 25]) { runner.tree.props.onPointerMove(Pointer(x, 15)); await Drain(runner); }
	assert.deepEqual(Rendered(server).slice(1), ["live 11,10"], "one render at a time");
	await connection.check(); runner.flush();
	assert.equal(Handles(runner).length, 8, "extra frames do not end the drag");
	server.renderGate.resolve(); server.renderGate = null; await Drain(runner);
	assert.deepEqual(Rendered(server).slice(1), ["live 11,10", "live 20,10"], "positions passed during a render are skipped");
	runner.tree.props.onPointerUp(Pointer(25, 15)); runner.flush();
	assert.equal(server.edits, 1); assert.deepEqual(server.edited, { x: 20, y: 10, width: 20, height: 20 });
	assert.equal(Elements(runner.tree, element => element.props?.["data-native-selection"]).length, 1);
	await capture();
	assert.equal(Rendered(server).at(-1), props.source);
	assert.equal(connection.getSnapshot().phase, "connected"); assert.equal(Handles(runner).length, 8);
});

test("snapping aligns dragged edges to the parent grid and leaves other axes exact", () => {
	const initial = { path: "0.0", name: "Child", x: 13, y: 12, width: 21, height: 20 };
	const origin = { x: 3, y: 0 };
	const Snap = (change, mode, grid = 5) => { const { x, y, width, height } = SnapRect({ ...initial, ...change }, initial, mode, origin, grid); return [x, y, width, height]; };
	assert.deepEqual(Snap({ x: 21 }, "move"), [23, 12, 21, 20], "the untouched y stays off-grid");
	assert.deepEqual(Snap({ width: 28 }, "e"), [13, 12, 30, 20]);
	assert.deepEqual(Snap({ x: 17, width: 17 }, "w"), [18, 12, 16, 20], "the right edge does not move");
	assert.deepEqual(Snap({ width: 2 }, "e"), [13, 12, 2, 20], "never collapses");
	assert.deepEqual(Snap({ x: 21 }, "move", 0), [21, 12, 21, 20]);
});

test("snapped drags commit grid positions, skip renders inside one step, and Alt moves freely", async t => {
	const { server, runner, capture } = await Viewport(t);
	runner.props = { ...runner.props, snapSize: 5 }; runner.dirty = true; runner.flush();
	await capture();
	runner.tree.props.onPointerDown(Pointer(15, 15)); runner.flush();
	for (const x of [16, 17, 23, 24]) { runner.tree.props.onPointerMove(Pointer(x, 15)); await Drain(runner); }
	assert.deepEqual(Rendered(server).slice(1), ["live 20,10"]);
	runner.tree.props.onPointerUp(Pointer(24, 15)); runner.flush(); await capture();
	assert.equal(server.edited.x, 20);
	runner.tree.props.onPointerDown(Pointer(15, 15)); runner.flush();
	runner.tree.props.onPointerMove({ ...Pointer(18, 15), altKey: true }); await Drain(runner);
	runner.tree.props.onPointerUp(Pointer(18, 15)); runner.flush();
	assert.equal(server.edited.x, 13);
});

test("smart guides win over the grid, draw a line, and are ignored with Alt or when off", async t => {
	const { server, runner, capture } = await Viewport(t);
	const Guides = () => Elements(runner.tree, element => element.props?.["data-native-guide"]);
	const Drag = async (event, props) => {
		runner.props = { ...runner.props, snapSize: 5, ...props }; runner.dirty = true; runner.flush(); await capture();
		runner.tree.props.onPointerDown(Pointer(15, 15)); runner.flush();
		runner.tree.props.onPointerMove(event); await Drain(runner);
		const lines = Guides().length;
		runner.tree.props.onPointerUp(event); runner.flush();
		assert.equal(Guides().length, 0, "lines disappear on drop");
		return [server.edited.x, lines];
	};
	// The child starts at x 10, 20 wide, so 150 centers it in the 320 wide parent.
	assert.deepEqual(await Drag(Pointer(158, 15), { guidesEnabled: true }), [150, 1]);
	assert.deepEqual(await Drag({ ...Pointer(158, 15), altKey: true }, { guidesEnabled: true }), [153, 0]);
	assert.deepEqual(await Drag(Pointer(158, 15), { guidesEnabled: false }), [155, 0]);
});

test("a cancelled drag edits nothing and renders the real layout again", async t => {
	const { connection, server, runner, props, capture } = await Viewport(t);
	await capture();
	runner.tree.props.onPointerDown(Pointer(15, 15)); runner.flush();
	runner.tree.props.onPointerMove(Pointer(40, 15)); await Drain(runner);
	runner.tree.props.onPointerCancel(Pointer(40, 15)); runner.flush(); await capture();
	assert.equal(server.edits, 0); assert.equal(Rendered(server).at(-1), props.source);
	assert.equal(connection.getSnapshot().phase, "connected");
});

test("a failed live frame stops live updates but not the drag", async t => {
	const { server, runner, capture } = await Viewport(t);
	await capture();
	runner.tree.props.onPointerDown(Pointer(15, 15)); runner.flush();
	server.renderError = true;
	runner.tree.props.onPointerMove(Pointer(30, 15)); await Drain(runner);
	const count = Rendered(server).length;
	runner.tree.props.onPointerMove(Pointer(40, 15)); await Drain(runner);
	assert.equal(Rendered(server).length, count);
	server.renderError = false;
	runner.tree.props.onPointerUp(Pointer(40, 15)); runner.flush(); await capture();
	assert.equal(server.edits, 1); assert.equal(Handles(runner).length, 8);
});

test("the busy notice appears only when an update is slow", async t => {
	const { server, runner, capture } = await Viewport(t);
	await capture();
	const Notices = () => Elements(runner.tree, element => element.props?.role === "status").length;
	server.renderGate = Deferred();
	runner.props = { ...runner.props, source: "changed" }; runner.dirty = true; runner.flush();
	t.mock.timers.tick(100); await Drain(runner); assert.equal(Notices(), 0);
	t.mock.timers.tick(500); await Drain(runner); assert.equal(Notices(), 1);
	server.renderGate.resolve(); await Drain(runner); assert.equal(Notices(), 0);
});

test("header owns monitoring independently of source and exposes meaningful accessible status text", () => {
	const app = readFileSync("src/App.tsx", "utf8");
	assert.match(app, /nativeConnection\.start\(\)/);
	assert.match(app, /return \(\) => nativeConnection\.stop\(\)/);
	assert.match(app, /data-native-status=\{nativeStatus.phase\} role="status" aria-live="polite" aria-atomic="true"/);
	assert.match(app, /native-connection-detail">\{nativeStatus.message\}/);
	assert.match(app, /NativeEnfusionViewport connection=\{nativeConnection\}/);
});
