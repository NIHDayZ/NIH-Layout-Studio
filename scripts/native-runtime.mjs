/** Prepares the native preview files and writes the paths to use as JSON. Exit 3 = choose the app folder, 4 = choose the DayZ folder. */
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { EnsureRuntime, MissingFolderError } from '../tools/native-unified-host/native-runtime.mjs';

const { values } = parseArgs({ options: {
	app: { type: 'string' }, dayz: { type: 'string' }, home: { type: 'string' }, shell: { type: 'string' },
	steam: { type: 'string', multiple: true }, out: { type: 'string' }, force: { type: 'boolean' }
} });
try {
	const home = values.home || (process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'NIH', 'LayoutStudio'));
	if (!home || !values.out) throw new Error('--out is required, and --home when LOCALAPPDATA is not set');
	const runtime = await EnsureRuntime({
		home, env: process.env, appFolder: values.app, dayzFolder: values.dayz, force: values.force,
		steamRoots: values.steam ?? [], shell: values.shell, log: message => console.log(`[Preview files] ${message}`)
	});
	await writeFile(values.out, JSON.stringify({ host: runtime.host, diag: runtime.diag, project: runtime.project, dayz: runtime.dayz }));
} catch (error) {
	console.error(`[Preview files] ${error.message}`);
	process.exitCode = error instanceof MissingFolderError ? (error.kind === 'app' ? 3 : 4) : 1;
}
