import { execFile } from 'node:child_process';

function Delay(ms) {
	return new Promise(resolve => setTimeout(resolve, ms));
}

function ForceWindowsTree(pid) {
	return new Promise(resolve => {
		execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 2500 }, error => {
			resolve(error ? `taskkill: ${error.message}` : 'taskkill completed');
		});
	});
}

// Operates exclusively on the process handle spawned by NativeUnifiedHost.
// Returns a diagnostic; the caller must enforce a final service shutdown deadline.
export async function StopNativeChild(child, options = {}) {
	if (!child) return { closed: true, forced: false, detail: 'no native child' };
	const platform = options.platform ?? process.platform;
	const graceMs = options.graceMs ?? 1200;
	const forceWaitMs = options.forceWaitMs ?? 1000;
	const forceTree = options.forceTree ?? ForceWindowsTree;
	let didClose = child.exitCode !== null || child.signalCode !== null;
	const closePromise = new Promise(resolve => {
		if (didClose) return resolve(true);
		child.once('close', () => { didClose = true; resolve(true); });
	});
	try {
		if (!didClose) child.kill('SIGTERM');
	} catch (error) {
		// A failed graceful signal still permits the bounded force-stop attempt.
	}
	if (didClose || await Promise.race([closePromise, Delay(graceMs).then(() => false)])) {
		return { closed: true, forced: false, detail: 'native child closed gracefully' };
	}
	let detail;
	if (platform === 'win32' && Number.isSafeInteger(child.pid) && child.pid > 0) {
		detail = await forceTree(child.pid);
	} else {
		try { child.kill('SIGKILL'); detail = 'SIGKILL sent'; }
		catch (error) { detail = `SIGKILL failed: ${error.message}`; }
	}
	const closed = didClose || await Promise.race([closePromise, Delay(forceWaitMs).then(() => false)]);
	return { closed, forced: true, detail };
}
