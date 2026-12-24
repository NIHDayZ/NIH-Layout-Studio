#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const required = [
	'typecheck',
	'build',
	'test:native-connection',
	'test:native-bridge',
	'test:native-runtime',
	'test:geometry-engine',
	'test:grid-layout',
	'test:layout-ids',
	'test:bc7',
	'test:fnt5',
	'test:sdf-preview',
	'test:imageset',
	'test:dependencies',
	'test:tree-search',
	'test:image-search',
	'test:smart-guides',
	'test:widget-census',
];

function ParseOptions(argv) {
	const options = { corpusPaths: [], expectFiles: null, bc7Reference: false, outDir: null };
	for (let i = 0; i < argv.length; ++i) {
		const arg = argv[i];
		if (arg === '--corpus') {
			const value = argv[++i];
			if (!value || value.startsWith('--')) throw new Error('--corpus needs a directory');
			options.corpusPaths.push(resolve(value));
		} else if (arg === '--expect-files') {
			const value = argv[++i];
			if (!value || !/^\d+$/.test(value)) throw new Error('--expect-files requires an integer');
			options.expectFiles = Number(value);
		} else if (arg === '--bc7-reference') {
			options.bc7Reference = true;
		} else if (arg === '--out') {
			const value = argv[++i];
			if (!value || value.startsWith('--')) throw new Error('--out needs a directory');
			options.outDir = resolve(value);
		} else if (arg === '--help') {
			console.log('Usage: npm test -- [--corpus DIR ...] [--expect-files N] [--bc7-reference] [--out DIR]');
			process.exit(0);
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}
	if (options.expectFiles !== null && options.corpusPaths.length === 0) {
		throw new Error('--expect-files requires at least one --corpus DIR');
	}
	for (const corpusPath of options.corpusPaths) {
		if (!existsSync(corpusPath) || !statSync(corpusPath).isDirectory()) {
			throw new Error(`Corpus directory missing: ${corpusPath}`);
		}
	}
	return options;
}

function FormatStamp(date) {
	return date.toISOString().replace(/[:.]/g, '-');
}

function RunCommand(name, args, outDir, logName = name) {
	const started = Date.now();
	const invocation = [process.platform === 'win32' ? 'npm.cmd' : 'npm', 'run', name, ...args];
	console.log(`\n=== ${invocation.join(' ')} ===`);
	const child = spawnSync(invocation[0], invocation.slice(1), {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024,
		windowsHide: true,
		shell: process.platform === 'win32',
	});
	const stdout = child.stdout ?? '';
	const stderr = child.stderr ?? '';
	const safeName = logName.replace(/[^A-Za-z0-9_-]/g, '_');
	writeFileSync(join(outDir, `${safeName}.log`), stdout + (stderr ? `\n--- stderr ---\n${stderr}` : ''), 'utf8');
	if (child.error) console.error(child.error.message);
	const status = child.error || child.status !== 0 ? 'FAIL' : 'PASS';
	console.log(`${status}: ${name} (exit ${child.status ?? 'spawn error'})`);
	if (status === 'FAIL') console.log((stdout + '\n' + stderr).split(/\r?\n/).slice(-18).join('\n'));
	return { command: name, status, exitCode: child.status, durationSeconds: Number(((Date.now()-started)/1000).toFixed(2)), log: `${safeName}.log`, spawnError: child.error?.message ?? null };
}

function Main() {
	const options = ParseOptions(process.argv.slice(2));
	const outDir = options.outDir ?? resolve(root, 'regression-evidence', `prepared-${FormatStamp(new Date())}`);
	if (existsSync(outDir)) throw new Error(`Output directory exists: ${outDir}`);
	mkdirSync(outDir, { recursive: true });
	const results = [];
	for (const script of required) {
		results.push(RunCommand(script, [], outDir));
	}
	if (options.corpusPaths.length) {
		const args = ['--', ...options.corpusPaths];
		if (options.expectFiles !== null) args.push(`--expect-files=${options.expectFiles}`);
		results.push(RunCommand('test:layout-corpus', args, outDir));
	} else {
		results.push({ command: 'test:layout-corpus', status: 'SKIP', reason: 'Requires --corpus DIR; not a default regression failure' });
	}
	if (options.bc7Reference) {
		const compiler = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['cc'], { encoding: 'utf8' });
		if (compiler.status !== 0) results.push({ command: 'test:bc7:reference', status: 'SKIP', reason: 'No cc compiler on PATH' });
		else results.push(RunCommand('test:bc7:reference', [], outDir));
	} else {
		results.push({ command: 'test:bc7:reference', status: 'SKIP', reason: 'Optional: use --bc7-reference' });
	}
	const summary = {
		version: '0.9.7a',
		startedUtc: new Date().toISOString(),
		repositoryRoot: root,
		counts: {
			passed: results.filter(x => x.status === 'PASS').length,
			failed: results.filter(x => x.status === 'FAIL').length,
			skipped: results.filter(x => x.status === 'SKIP').length,
		},
		results,
	};
	writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
	console.log(`\n=== REGRESSION SUMMARY ===\nPASS=${summary.counts.passed} FAIL=${summary.counts.failed} SKIP=${summary.counts.skipped}`);
	console.log(`Evidence: ${outDir}`);
	console.log('Manual editor end-to-end acceptance is a separate release gate.');
	process.exitCode = summary.counts.failed ? 1 : 0;
}

try { Main(); } catch (error) { console.error(`REGRESSION RUNNER ERROR: ${error.message}`); process.exitCode = 2; }
