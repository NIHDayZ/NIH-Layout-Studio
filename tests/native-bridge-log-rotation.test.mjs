import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, appendFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

async function FreePort() {
	const server = createServer();
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	const port = server.address().port;
	await new Promise(resolve => server.close(resolve));
	return port;
}
async function AwaitHealth(base) {
	for (let i = 0; i < 80; ++i) {
		try {
			const result = await fetch(`${base}/health`);
			if (result.ok) return await result.json();
		} catch {}
		await delay(50);
	}
	throw new Error('Bridge did not start');
}
function NativeTree(n) {
	return `[NIH_LH] COMMAND|${n}|VIRTUAL\n[NIH_LH] ATTEMPT|${n}|VIRTUAL|NIH_LayoutLiveProbe/Live.layout\n[NIH_LH] RELOAD_OK|${n}|VIRTUAL|NIH_LayoutLiveProbe/Live.layout\n[NIH_LH] BEGIN_TREE|6|VIRTUAL\n[NIH_LH] TREE|0|0|Root|0|0|1920|1080\n[NIH_LH] TREE|0.0|1|Panel|30|40|200|80\n[NIH_LH] END_TREE|6|VIRTUAL\n`;
}
test('acknowledgment finds rotated log and rejects old reused command sequence', async () => {
	const root = await mkdtemp(join(tmpdir(), 'nih-native-bridge-'));
	const profile = join(root, 'profile');
	const layout = join(root, 'mount', 'Live.layout');
	const logA = join(profile, 'script_2026-12-05_00-00-01.log');
	const logB = join(profile, 'script_2026-12-05_00-01-00.log');
	await mkdir(profile, { recursive: true });
	// Old log deliberately contains a command with sequence 1 to test replay prevention.
	await writeFile(logA, NativeTree(1));
	const port = await FreePort();
	const script = fileURLToPath(new URL('../tools/native-bridge/server.mjs', import.meta.url));
	const child = spawn(process.execPath, [script], { env: {
		...process.env,
		NIH_BRIDGE_PORT: String(port), NIH_BULDOZER_PROFILE: profile,
		NIH_NATIVE_LAYOUT: layout,
		NIH_BULDOZER_LOG: logA
	}, stdio: 'pipe' });
	try {
		const base = `http://127.0.0.1:${port}`;
		const health = await AwaitHealth(base);
		assert.equal(health.logMode, 'pinned-plus-auto-discovery');
		const sent = await fetch(`${base}/reload`, {
			method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'FrameWidgetClass Root {}'
		});
		assert.equal(sent.status, 202);
		const { sequence } = await sent.json();
		assert.equal(sequence, 1);
		const before = await (await fetch(`${base}/status?sequence=1`)).json();
		assert.equal(before.state, 'queued', 'previous log must not satisfy new command');
		await writeFile(logB, NativeTree(sequence));
		const after = await (await fetch(`${base}/status?sequence=1`)).json();
		assert.equal(after.state, 'measured');
		assert.equal(after.nodes.length, 2);
		assert.equal(after.nodes[1].x, 30);
		assert.equal(after.log, logB);
		assert.match(await readFile(layout, 'utf8'), /FrameWidgetClass/);
	} finally {
		child.kill();
		await rm(root, { recursive: true, force: true });
	}
});

test('appended log data is accepted only after command submission', async () => {
	const root = await mkdtemp(join(tmpdir(), 'nih-native-bridge-'));
	const profile = join(root, 'profile');
	const log = join(profile, 'script_latest.log');
	await mkdir(profile, { recursive: true });
	await writeFile(log, NativeTree(1));
	const port = await FreePort();
	const script = fileURLToPath(new URL('../tools/native-bridge/server.mjs', import.meta.url));
	const child = spawn(process.execPath, [script], { env: {
		...process.env, NIH_BRIDGE_PORT: String(port), NIH_BULDOZER_PROFILE: profile,
		NIH_NATIVE_LAYOUT: join(root, 'Live.layout')
	}, stdio: 'pipe' });
	try {
		const base = `http://127.0.0.1:${port}`;
		await AwaitHealth(base);
		const sent = await fetch(`${base}/reload`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'FrameWidgetClass Root {}' });
		assert.equal(sent.status, 202);
		assert.equal((await (await fetch(`${base}/status?sequence=1`)).json()).state, 'queued');
		await appendFile(log, NativeTree(1));
		const status = await (await fetch(`${base}/status?sequence=1`)).json();
		assert.equal(status.state, 'measured');
		assert.equal(status.nodes.length, 2);
	} finally {
		child.kill();
		await rm(root, { recursive: true, force: true });
	}
});
