import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rename, stat, copyFile, readdir, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const host = '127.0.0.1';
const port = Number(process.env.NIH_BRIDGE_PORT || 48761);
const profile = resolve(process.env.NIH_BULDOZER_PROFILE || 'P:\\Buldozer');
const layoutPath = resolve(process.env.NIH_NATIVE_LAYOUT || 'P:\\NIH_LayoutLiveProbe\\Live.layout');
const pinnedLog = process.env.NIH_BULDOZER_LOG ? resolve(process.env.NIH_BULDOZER_LOG) : null;
const commandDir = join(profile, 'NIH', 'BuldozerLooseReload');
const counterPath = join(commandDir, 'sequence.txt');
const commandPath = join(commandDir, 'command.txt');
const MAX_LAYOUT = 2 * 1024 * 1024;
let nextSequence = 0;
let latest = null;
let requestInProgress = false;
const LOG_LIMIT = 20;
const LOG_BYTES_LIMIT = 12 * 1024 * 1024;

function AllowedOrigin(request) {
	const origin = request.headers.origin;
	if (!origin) return true;
	try {
		const url = new URL(origin);
		return url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
	} catch { return false; }
}
function Respond(res, code, data, origin) {
	res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...(origin ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : {}) });
	res.end(JSON.stringify(data));
}
async function ReadBody(req) {
	const chunks = []; let length = 0;
	for await (const chunk of req) {
		length += chunk.length;
		if (length > MAX_LAYOUT) throw new Error('Layout exceeds 2 MiB limit');
		chunks.push(chunk);
	}
	return Buffer.concat(chunks).toString('utf8');
}
async function EnsureFileBackup(path) {
	try { await stat(path + '.native-bridge-backup'); return; } catch {}
	try { await copyFile(path, path + '.native-bridge-backup', 1); } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'EEXIST') throw error; }
}
async function AtomicWrite(path, data) {
	await mkdir(dirname(path), { recursive: true });
	const temp = join(dirname(path), `.nih-native-${randomUUID()}.tmp`);
	try { await writeFile(temp, data, 'utf8'); await rename(temp, path); }
	finally { try { await unlink(temp); } catch {} }
}
// At submission, record byte offsets for all existing script logs. New files are
// read from offset zero, while older files are read only after the recorded EOF.
// This prevents accepting an earlier Buldozer session that reused a sequence.
async function EnumerateLogs() {
	const candidates = new Set();
	if (pinnedLog) candidates.add(pinnedLog);
	const folders = new Set([profile, ...(pinnedLog ? [dirname(pinnedLog)] : [])]);
	for (const folder of folders) {
		let entries;
		try { entries = await readdir(folder, { withFileTypes: true }); } catch { continue; }
		for (const entry of entries) {
			if (entry.isFile() && /^script(?:_.*)?\.(?:log|rpt)$/i.test(entry.name))
				candidates.add(join(folder, entry.name));
		}
	}
	const available = [];
	for (const path of candidates) {
		try {
			const info = await stat(path);
			if (info.isFile()) available.push({ path, size: info.size, mtimeMs: info.mtimeMs, birthtimeMs: info.birthtimeMs });
		} catch { /* Log rotation can race the directory scan. */ }
	}
	return available.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, LOG_LIMIT);
}
async function ReadSince(info, boundary) {
	// A rotated or replaced log may shrink. Start from zero only when the file
	// itself is newer than the submitted command; otherwise reject stale data.
	let start = boundary?.size ?? 0;
	if (boundary && info.size < boundary.size) {
		if (info.mtimeMs < latest.submittedAt) return '';
		start = 0;
	}
	if (!boundary && info.mtimeMs < latest.submittedAt - 1500) return '';
	if (info.size - start > LOG_BYTES_LIMIT) return '';
	const buffer = await readFile(info.path);
	if (start >= buffer.length) return '';
	return buffer.subarray(start).toString('utf8');
}
function ParseAcknowledgment(text, sequence) {
	const lines = text.split(/\r?\n/);
	const command = lines.findIndex(line => line.includes(`[NIH_LH] COMMAND|${sequence}|VIRTUAL`));
	if (command < 0) return null;
	const after = lines.slice(command + 1);
	const ok = after.findIndex(line => line.includes(`[NIH_LH] RELOAD_OK|${sequence}|VIRTUAL|`));
	const failed = after.findIndex(line => line.includes(`[NIH_LH] LOAD_FAILED|${sequence}|`));
	if (failed >= 0 && (ok < 0 || failed < ok)) return { state: 'failed', note: after[failed] };
	if (ok < 0) return { state: 'queued', note: 'Engine command observed; native reload pending' };
	const begin = after.findIndex((line, i) => i > ok && line.includes('[NIH_LH] BEGIN_TREE|6|VIRTUAL'));
	const end = after.findIndex((line, i) => begin >= 0 && i > begin && line.includes('[NIH_LH] END_TREE|6|VIRTUAL'));
	if (end < 0) return { state: 'loaded', note: 'Engine reload acknowledged; geometry pending' };
	const nodes = after.slice(begin + 1, end).filter(line => line.includes('[NIH_LH] TREE|')).map(line => {
		const parts = line.split('[NIH_LH] TREE|')[1].trim().split('|');
		if (parts.length < 7) return null;
		const [path, depth, name, x, y, width, height] = parts;
		const result = { path, depth: Number(depth), name, x: Number(x), y: Number(y), width: Number(width), height: Number(height) };
		return [result.x, result.y, result.width, result.height].every(Number.isFinite) ? result : null;
	}).filter(Boolean);
	return { state: 'measured', nodes };
}
async function GetAck(sequence) {
	const logs = await EnumerateLogs();
	for (const info of logs) {
		const boundary = latest.logBoundaries.get(info.path);
		let content;
		try { content = await ReadSince(info, boundary); } catch { continue; }
		const result = ParseAcknowledgment(content, sequence);
		if (result) return { ...result, log: info.path };
	}
	return { state: 'queued', note: 'Engine command acknowledgment pending (searching current and rotated script logs)' };
}
const server = createServer(async (req, res) => {
	if (!AllowedOrigin(req) || !['127.0.0.1', 'localhost'].includes((req.headers.host || '').split(':')[0])) return Respond(res, 403, { error: 'Local origin required' });
	const origin = req.headers.origin;
	if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': origin || 'http://localhost:5173', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' }); res.end(); return; }
	try {
		const url = new URL(req.url || '/', `http://${host}:${port}`);
		if (req.method === 'GET' && url.pathname === '/health') return Respond(res, 200, { ok: true, backend: 'buldozer-v06', logConfigured: Boolean(pinnedLog), logMode: pinnedLog ? 'pinned-plus-auto-discovery' : 'auto-discovery' }, origin);
		if (req.method === 'GET' && url.pathname === '/status') {
			const sequence = Number(url.searchParams.get('sequence'));
			if (!Number.isSafeInteger(sequence) || sequence <= 0 || !latest || sequence !== latest.sequence) return Respond(res, 400, { error: 'Unknown sequence' }, origin);
			return Respond(res, 200, { sequence, ...await GetAck(sequence) }, origin);
		}
		if (req.method === 'POST' && url.pathname === '/reload') {
			if (requestInProgress) return Respond(res, 409, { error: 'Another native reload is in progress' }, origin);
			requestInProgress = true;
			try {
			if (!req.headers['content-type']?.startsWith('text/plain')) return Respond(res, 415, { error: 'Expected text/plain layout source' }, origin);
			const source = await ReadBody(req);
			if (!source.trim() || !/WidgetClass\b/.test(source)) return Respond(res, 400, { error: 'Expected nonempty .layout source' }, origin);
			await mkdir(commandDir, { recursive: true });
			const previous = Number((await readFile(counterPath, 'utf8').catch(() => '0')).trim()) || 0;
			nextSequence = Math.max(nextSequence, previous) + 1;
			const logBoundaries = new Map((await EnumerateLogs()).map(info => [info.path, { size: info.size }]));
			const submittedAt = Date.now();
			await EnsureFileBackup(layoutPath);
			await AtomicWrite(layoutPath, source);
			await AtomicWrite(counterPath, String(nextSequence));
			await AtomicWrite(commandPath, `${nextSequence}\nVIRTUAL\n`);
			latest = { sequence: nextSequence, submittedAt, logBoundaries };
			return Respond(res, 202, { sequence: nextSequence, state: 'queued', note: 'Command delivered; engine acknowledgment not yet verified' }, origin);
			} finally { requestInProgress = false; }
		}
		Respond(res, 404, { error: 'Unknown route' }, origin);
	} catch (error) {
		console.error('[NIH Native Bridge] Request failed:', error);
		Respond(res, 500, { error: 'Internal server error' }, origin);
	}
});
server.listen(port, host, () => console.log(`[NIH Native Bridge] http://${host}:${port} profile=${profile} layout=${layoutPath}`));
