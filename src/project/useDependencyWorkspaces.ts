import { useEffect, useMemo, useRef, useState } from "react";
import { InsertInRememberedOrder, MoveItem } from "./DependencyOrder";
import { IsSameFolder, LoadDependencies, SaveDependencies, type StoredDependency } from "./DependencyStore";
import type { ProjectWorkspaceModel } from "./ProjectTypes";
import { BuildProjectWorkspace, DisposeProjectWorkspace } from "./ProjectWorkspace";

interface LoadedDependency extends StoredDependency {
	workspace: ProjectWorkspaceModel;
	/** Added while no source project was open, so the next one opened may adopt it. */
	unassigned: boolean;
}

interface DependencyWorkspaceOptions {
	collectFiles: (handle: any, name: string) => Promise<{ files: File[]; skipped: string[] }>;
	onLoadStart: () => void;
	onTextureProgress: (progress: { completed: number; total: number }) => void;
	onError: (message: string | null) => void;
}

function ErrorText(error: unknown) {
	return error instanceof Error ? error.message : String(error);
}

function Stored({ id, name, handle }: StoredDependency): StoredDependency {
	return { id, name, handle };
}

/**
 * Owns loaded dependency mods, their order, and the remembered set of the open source project.
 * Refs hold the current value because loading spans awaits; state only mirrors them for rendering.
 */
export function useDependencyWorkspaces(options: DependencyWorkspaceOptions) {
	const [loaded, setLoaded] = useState<LoadedDependency[]>([]);
	const [pending, setPending] = useState<StoredDependency[]>([]);
	const [loading, setLoading] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);
	const loadedRef = useRef<LoadedDependency[]>([]);
	const pendingRef = useRef<StoredDependency[]>([]);
	const orderRef = useRef<string[]>([]);
	const projectRef = useRef<any>(null);
	const sessionRef = useRef(0);

	useEffect(() => () => { for (const dependency of loadedRef.current) DisposeProjectWorkspace(dependency.workspace); }, []);

	function Show(nextLoaded: LoadedDependency[], nextPending: StoredDependency[]) {
		const kept = new Set(nextLoaded.map((dependency) => dependency.workspace));
		for (const dependency of loadedRef.current) {
			if (!kept.has(dependency.workspace))
				DisposeProjectWorkspace(dependency.workspace);
		}
		loadedRef.current = nextLoaded;
		pendingRef.current = nextPending;
		setLoaded(nextLoaded);
		setPending(nextPending);
	}

	/** Applies a change and remembers it. Pending entries stay remembered until loaded or forgotten. */
	function Commit(nextLoaded: LoadedDependency[], nextPending = pendingRef.current) {
		const project = projectRef.current;
		if (!project) {
			Show(nextLoaded, nextPending);
			return;
		}
		Show(nextLoaded.map((dependency) => ({ ...dependency, unassigned: false })), nextPending);
		let remembered = nextLoaded.map(Stored);
		for (const dependency of nextPending)
			remembered = InsertInRememberedOrder(remembered, Stored(dependency), orderRef.current);
		orderRef.current = remembered.map((dependency) => dependency.id);
		SaveDependencies(project, remembered).catch((error) => setNotice(`Dependencies could not be remembered: ${ErrorText(error)}`));
	}

	async function FindMatch<T extends StoredDependency>(items: T[], handle: any | null, name: string): Promise<T | undefined> {
		for (const item of items) {
			if (await IsSameFolder(item.handle, handle) || (!item.handle && !handle && item.name === name))
				return item;
		}
		return undefined;
	}

	/** Reads a dependency folder and reports anything the browser could not open. */
	async function Collect(handle: any): Promise<{ files: File[]; warning: string | null }> {
		const { files, skipped } = await options.collectFiles(handle, handle.name || "Dependency");
		if (files.length === 0)
			throw new Error(`No accessible files found under ${handle.name}. Select the mod root containing its resource folders.`);
		if (skipped.length === 0)
			return { files, warning: null };
		console.warn(`[NIH Layout Studio] Dependency ${handle.name}: unreadable entries skipped`, skipped);
		return { files, warning: `${handle.name}: ${skipped.length} unreadable entries skipped, so some resources may be reported missing` };
	}

	async function Add(files: File[], handle: any | null) {
		const workspace = await BuildProjectWorkspace(files, options.onTextureProgress);
		const name = handle?.name ?? workspace.name;
		const existing = await FindMatch(loadedRef.current, handle, name);
		// A remembered upload has no handle, so a source folder of the same name may take its place.
		const remembered = await FindMatch(pendingRef.current, handle, name) ?? pendingRef.current.find((dependency) => !dependency.handle && dependency.name === name);
		if (existing) {
			// Adding the same folder again refreshes it in place instead of listing it twice.
			Commit(loadedRef.current.map((dependency) => dependency.id === existing.id ? { ...dependency, workspace } : dependency));
			return;
		}
		const added: LoadedDependency = { id: remembered?.id ?? crypto.randomUUID(), name, handle, workspace, unassigned: !projectRef.current };
		Commit(InsertInRememberedOrder(loadedRef.current, added, orderRef.current), pendingRef.current.filter((dependency) => dependency.id !== added.id));
	}

	async function RunLoad(action: () => Promise<void>) {
		options.onLoadStart();
		setLoading(true);
		setNotice(null);
		try {
			await action();
			options.onError(null);
		} catch (error) {
			if ((error as DOMException)?.name !== "AbortError")
				options.onError(ErrorText(error));
		} finally {
			setLoading(false);
		}
	}

	async function AddFiles(files: File[]) {
		if (files.length > 0)
			await RunLoad(() => Add(files, null));
	}

	async function AddFolder(picker: (settings: object) => Promise<any>) {
		await RunLoad(async () => {
			const handle = await picker({ mode: "read", id: "nih-layout-studio-dependency-mod" });
			const { files, warning } = await Collect(handle);
			await Add(files, handle);
			setNotice(warning);
		});
	}

	/** Call when the open project changes; pass null when it has no reusable folder handle. */
	async function BeginProject(handle: any | null) {
		const session = ++sessionRef.current;
		projectRef.current = handle;
		orderRef.current = [];
		setNotice(null);
		Show(loadedRef.current, []);
		if (!handle)
			return;
		try {
			const remembered = await LoadDependencies(handle);
			const matches = new Map<string, LoadedDependency>();
			const missing: StoredDependency[] = [];
			for (const dependency of remembered) {
				const match = await FindMatch(loadedRef.current, dependency.handle, dependency.name);
				if (match)
					matches.set(match.id, { ...match, id: dependency.id });
				else
					missing.push(dependency);
			}
			if (session !== sessionRef.current)
				return;
			if (remembered.length === 0) {
				// Mods loaded from the welcome screen belong to the project opened next.
				// Mods left over from another project do not.
				if (loadedRef.current.length > 0 && loadedRef.current.every((dependency) => dependency.unassigned))
					Commit(loadedRef.current);
				return;
			}
			orderRef.current = remembered.map((dependency) => dependency.id);
			let next: LoadedDependency[] = [];
			for (const dependency of matches.values())
				next = InsertInRememberedOrder(next, dependency, orderRef.current);
			Show([...next, ...loadedRef.current.filter((dependency) => !matches.has(dependency.id))], missing);
		} catch (error) {
			if (session === sessionRef.current)
				setNotice(`Remembered dependencies could not be read: ${ErrorText(error)}`);
		}
	}

	/** Must be called from a click: browsers only show the folder permission prompt after a user action. */
	async function LoadPending() {
		const session = sessionRef.current;
		await RunLoad(async () => {
			const messages: string[] = [];
			const allowed: StoredDependency[] = [];
			for (const dependency of pendingRef.current) {
				if (!dependency.handle) {
					messages.push(`${dependency.name}: uploaded folder, add it again`);
					continue;
				}
				try {
					if (await dependency.handle.requestPermission({ mode: "read" }) === "granted")
						allowed.push(dependency);
					else
						messages.push(`${dependency.name}: folder access was not granted`);
				} catch (error) {
					messages.push(`${dependency.name}: ${ErrorText(error)}`);
				}
			}
			for (const dependency of allowed) {
				try {
					const { files, warning } = await Collect(dependency.handle);
					const workspace = await BuildProjectWorkspace(files, options.onTextureProgress);
					if (session !== sessionRef.current) {
						DisposeProjectWorkspace(workspace);
						return;
					}
					const next = InsertInRememberedOrder(loadedRef.current, { ...dependency, workspace, unassigned: false }, orderRef.current);
					Commit(next, pendingRef.current.filter((item) => item.id !== dependency.id));
					if (warning)
						messages.push(warning);
				} catch (error) {
					messages.push(`${dependency.name}: ${ErrorText(error)}`);
				}
			}
			if (messages.length > 0 && session === sessionRef.current)
				setNotice(messages.join("\n"));
		});
	}

	function Remove(index: number) {
		Commit(loadedRef.current.filter((_, itemIndex) => itemIndex !== index));
	}

	function Move(index: number, offset: number) {
		Commit(MoveItem(loadedRef.current, index, offset));
	}

	function UnloadAll() {
		Commit([]);
	}

	function ForgetPending() {
		setNotice(null);
		Commit(loadedRef.current, []);
	}

	const projects = useMemo(() => loaded.map((dependency) => dependency.workspace), [loaded]);
	return { projects, pending, loading, notice, AddFiles, AddFolder, BeginProject, LoadPending, ForgetPending, Remove, Move, UnloadAll };
}
