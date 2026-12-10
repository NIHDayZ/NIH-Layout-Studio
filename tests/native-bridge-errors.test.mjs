import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

async function Bridge(t, configure = async () => ({})) {
	const root = await mkdtemp(join(tmpdir(), 'nih-bridge-private-path-'));
	let child, exited;
	t.after(async () => {
		if (child) { child.kill(); await exited; }
		await rm(root, { recursive: true, force: true });
	});
	const overrides = await configure(root);
	const reservation = createServer();
	await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
	const port = reservation.address().port;
	await new Promise(resolve => reservation.close(resolve));
	child = spawn(process.execPath, [fileURLToPath(new URL('../tools/native-bridge/server.mjs', import.meta.url))], {
		env: { ...process.env, NIH_BRIDGE_PORT: String(port), NIH_BULDOZER_PROFILE: join(root, 'profile'), NIH_NATIVE_LAYOUT: join(root, 'Live.layout'), NIH_BULDOZER_LOG: '', ...overrides },
		stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
	});
	let stderr = '';
	child.stdout.resume();
	child.stderr.on('data', chunk => { stderr += chunk; });
	exited = once(child, 'exit');
	const base = `http://127.0.0.1:${port}`;
	for (let i = 0; i < 80; ++i) {
		try { if ((await fetch(`${base}/health`)).ok) return { base, root, diagnostics: () => stderr }; } catch {}
		await delay(50);
	}
	throw new Error(`Test bridge did not start: ${stderr}`);
}

async function AssertPrivateFailure(response, bridge, diagnostic) {
	assert.equal(response.status, 500);
	assert.match(response.headers.get('content-type'), /application\/json/);
	assert.equal(response.headers.get('cache-control'), 'no-store');
	assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:5173');
	const body = await response.text();
	assert.equal(body, JSON.stringify({ error: 'Internal server error' }));
	assert.ok(!body.includes(bridge.root), 'filesystem path must not reach clients');
	assert.doesNotMatch(body, /ENOENT|ENOTDIR|EEXIST|EISDIR|EPERM|Invalid URL|Layout exceeds|server\.mjs|\bat\s+.+:\d+/);
	for (let i = 0; i < 40 && !diagnostic.test(bridge.diagnostics()); ++i) await delay(10);
	assert.match(bridge.diagnostics(), /\[NIH Native Bridge\] Request failed:/);
	assert.match(bridge.diagnostics(), diagnostic, 'exception details remain available in server diagnostics');
}

const Reload = base => fetch(`${base}/reload`, { method: 'POST', headers: { 'Content-Type': 'text/plain', Origin: 'http://localhost:5173' }, body: 'FrameWidgetClass Root {}' });

test('profile filesystem errors return a fixed 500 response while diagnostics retain the private path and exception', async t => {
	const bridge = await Bridge(t, async root => {
		const profile = join(root, 'private-profile-file');
		await writeFile(profile, 'not a directory');
		return { NIH_BULDOZER_PROFILE: profile };
	});
	await AssertPrivateFailure(await Reload(bridge.base), bridge, /EEXIST|ENOTDIR/);
	assert.ok(bridge.diagnostics().includes(bridge.root));
	assert.match(bridge.diagnostics(), /\bat\s/);
	// The request lock is released after an exception; a later request remains 500, not 409.
	await AssertPrivateFailure(await Reload(bridge.base), bridge, /EEXIST|ENOTDIR/);
});

test('layout filesystem errors are sanitized through the same HTTP 500 handler', async t => {
	const bridge = await Bridge(t, async root => {
		const parent = join(root, 'private-layout-parent');
		await writeFile(parent, 'not a directory');
		return { NIH_NATIVE_LAYOUT: join(parent, 'private-source.layout') };
	});
	await AssertPrivateFailure(await Reload(bridge.base), bridge, /ENOTDIR|ENOENT|EEXIST/);
	assert.ok(bridge.diagnostics().includes(bridge.root));
});

test('body-read exceptions keep the existing 500 status without exposing exception messages or stack traces', async t => {
	const bridge = await Bridge(t);
	const response = await fetch(`${bridge.base}/reload`, {
		method: 'POST', headers: { 'Content-Type': 'text/plain', Origin: 'http://localhost:5173' }, body: 'x'.repeat(2 * 1024 * 1024 + 1)
	});
	await AssertPrivateFailure(response, bridge, /Layout exceeds 2 MiB limit/);
	assert.match(bridge.diagnostics(), /ReadBody/);
});

test('URL parsing exceptions on adjacent routes cannot expose error messages, input paths, or stacks', async t => {
	const bridge = await Bridge(t);
	for (const method of ['GET', 'POST']) {
		const response = await new Promise((resolve, reject) => {
			const req = request(bridge.base, { method, path: 'http://[private-path', headers: { Origin: 'http://localhost:5173' } }, res => {
				const chunks = [];
				res.on('data', chunk => chunks.push(chunk));
				res.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers: res.headers })));
				res.on('error', reject);
			});
			req.on('error', reject); req.end();
		});
		await AssertPrivateFailure(response, bridge, /Invalid URL/);
	}
});

test('adjacent validation errors and successful health/reload/status responses preserve their API contract', async t => {
	const bridge = await Bridge(t);
	const health = await fetch(`${bridge.base}/health`);
	assert.equal(health.status, 200);
	assert.deepEqual(await health.json(), { ok: true, backend: 'buldozer-v06', logConfigured: false, logMode: 'auto-discovery' });
	for (const [path, options, status, error] of [
		['/missing', {}, 404, 'Unknown route'],
		['/status?sequence=99', {}, 400, 'Unknown sequence'],
		['/reload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'invalid' }, 415, 'Expected text/plain layout source'],
		['/reload', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'invalid' }, 400, 'Expected nonempty .layout source'],
		['/health', { headers: { Origin: 'https://example.com' } }, 403, 'Local origin required']
	]) {
		const response = await fetch(`${bridge.base}${path}`, options);
		assert.equal(response.status, status); assert.deepEqual(await response.json(), { error });
	}
	const preflight = await fetch(`${bridge.base}/reload`, { method: 'OPTIONS' });
	assert.equal(preflight.status, 204);
	const reload = await Reload(bridge.base);
	assert.equal(reload.status, 202);
	assert.deepEqual(await reload.json(), { sequence: 1, state: 'queued', note: 'Command delivered; engine acknowledgment not yet verified' });
	const status = await fetch(`${bridge.base}/status?sequence=1`);
	assert.equal(status.status, 200); assert.equal((await status.json()).state, 'queued');
	assert.equal(bridge.diagnostics(), '');
});
