/** Keeps unsaved layouts in this browser so a crash or power cut does not lose them. */

export interface RecoveredLayout {
	fileName: string;
	projectPath: string | null;
	source: string;
	savedSource: string;
	fileHandle: any | null;
}

export interface RecoverySession {
	id: string;
	savedAt: number;
	projectName: string | null;
	projectHandle: any | null;
	layouts: RecoveredLayout[];
}

const DATABASE_NAME = "nih-layout-studio-recovery";
const STORE_NAME = "sessions";
const LOCK_PREFIX = "nih-layout-studio-session-";
const LOCK_RELEASE_MS = 1000;

const sessionId = crypto.randomUUID();
// The browser drops this lock when the window closes or crashes, which is how another
// window can tell abandoned work from work that is still open somewhere.
void navigator.locks?.request(LOCK_PREFIX + sessionId, () => new Promise(() => {}));

function RunRequest<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		const opening = indexedDB.open(DATABASE_NAME, 1);
		opening.onupgradeneeded = () => opening.result.createObjectStore(STORE_NAME, { keyPath: "id" });
		opening.onerror = () => reject(opening.error);
		opening.onsuccess = () => {
			const database = opening.result;
			try {
				// Strict waits for the disk, so a finished backup also survives a power cut.
				const transaction = database.transaction(STORE_NAME, mode, { durability: "strict" });
				const request = action(transaction.objectStore(STORE_NAME));
				transaction.oncomplete = () => { database.close(); resolve(request.result); };
				transaction.onabort = () => { database.close(); reject(transaction.error); };
			} catch (error) {
				database.close();
				reject(error);
			}
		};
	});
}

// An older backup must never land after a newer one.
let queue: Promise<unknown> = Promise.resolve();
let hasBackup = false;

/** Replaces this window's backup. An empty list removes it. */
export function SaveRecovery(session: Omit<RecoverySession, "id" | "savedAt">): Promise<void> {
	const run = queue.then(async () => {
		if (session.layouts.length > 0) {
			await RunRequest("readwrite", (store) => store.put({ ...session, id: sessionId, savedAt: Date.now() }));
			hasBackup = true;
		} else if (hasBackup) {
			await RunRequest("readwrite", (store) => store.delete(sessionId));
			hasBackup = false;
		}
	});
	queue = run.catch(() => undefined);
	return run;
}

export async function DeleteRecovery(id: string): Promise<void> {
	await RunRequest("readwrite", (store) => store.delete(id));
}

/** Backups left by windows that are no longer open, newest first. */
export async function LoadAbandonedRecoveries(): Promise<RecoverySession[]> {
	const sessions = (await RunRequest<RecoverySession[]>("readonly", (store) => store.getAll())).filter((session) => session.id !== sessionId);
	async function FilterAbandoned() {
		const held = new Set((await navigator.locks?.query())?.held?.map((lock) => lock.name));
		return sessions.filter((session) => !held.has(LOCK_PREFIX + session.id));
	}
	let abandoned = await FilterAbandoned();
	if (abandoned.length < sessions.length) {
		// After a reload the previous page can hold its lock for a moment longer.
		await new Promise((resolve) => setTimeout(resolve, LOCK_RELEASE_MS));
		abandoned = await FilterAbandoned();
	}
	return abandoned.sort((a, b) => b.savedAt - a.savedAt);
}

/** Handles kept between visits need the user's permission again. */
export async function RequestAccess(handle: any): Promise<boolean> {
	try {
		return await handle.requestPermission({ mode: "readwrite" }) === "granted";
	} catch {
		return false;
	}
}
