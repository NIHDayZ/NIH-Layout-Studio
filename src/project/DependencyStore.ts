/** One dependency mod of a project. Uploaded folders have no handle and cannot be reopened automatically. */
export interface StoredDependency {
	id: string;
	name: string;
	handle: any | null;
}

interface StoredDependencySet {
	id?: number;
	project: any;
	dependencies: StoredDependency[];
}

const DATABASE_NAME = "nih-layout-studio";
const STORE_NAME = "dependency-sets";

function RunRequest<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		const opening = indexedDB.open(DATABASE_NAME, 1);
		opening.onupgradeneeded = () => opening.result.createObjectStore(STORE_NAME, { keyPath: "id", autoIncrement: true });
		opening.onerror = () => reject(opening.error);
		opening.onsuccess = () => {
			const database = opening.result;
			const transaction = database.transaction(STORE_NAME, mode);
			const request = action(transaction.objectStore(STORE_NAME));
			transaction.oncomplete = () => { database.close(); resolve(request.result); };
			transaction.onabort = () => { database.close(); reject(transaction.error); };
		};
	});
}

export async function IsSameFolder(a: any | null, b: any | null): Promise<boolean> {
	return !!a && !!b && await a.isSameEntry(b);
}

// Folder names are not unique, so projects are matched by handle identity.
async function FindSet(project: any): Promise<StoredDependencySet | null> {
	const sets = await RunRequest<StoredDependencySet[]>("readonly", (store) => store.getAll());
	for (const set of sets) {
		if (await IsSameFolder(set.project, project))
			return set;
	}
	return null;
}

// Saves are find-then-write, so they run one at a time.
let queue: Promise<unknown> = Promise.resolve();

export function SaveDependencies(project: any, dependencies: StoredDependency[]): Promise<void> {
	const run = queue.then(async () => {
		const existing = await FindSet(project);
		if (dependencies.length > 0) {
			const next: StoredDependencySet = { project, dependencies };
			if (existing?.id !== undefined)
				next.id = existing.id;
			await RunRequest("readwrite", (store) => store.put(next));
		} else if (existing?.id !== undefined) {
			const id = existing.id;
			await RunRequest("readwrite", (store) => store.delete(id));
		}
	});
	queue = run.catch(() => undefined);
	return run;
}

export async function LoadDependencies(project: any): Promise<StoredDependency[]> {
	await queue;
	return (await FindSet(project))?.dependencies ?? [];
}
