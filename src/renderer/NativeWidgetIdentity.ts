import type { LayoutNode } from "../model/LayoutTypes";

export interface NativeIdentityRow {
	path: string;
	name: string;
}

export interface NativeWidgetIdentityMap {
	byNativePath: Map<string, LayoutNode>;
	bySourceNode: Map<LayoutNode, string>;
	unmatchedNative: number;
	unmatchedSource: number;
}

interface SourceEntry {
	node: LayoutNode;
	parent: LayoutNode | null;
	name: string;
}

/** Bind only independently verifiable widget identities; never assume source/native sibling indices coincide. */
export function BuildNativeWidgetIdentityMap(roots: readonly LayoutNode[], rows: readonly NativeIdentityRow[]): NativeWidgetIdentityMap {
	const entries: SourceEntry[] = [];
	const sourceByName = new Map<string, SourceEntry[]>();
	const nativeByName = new Map<string, NativeIdentityRow[]>();
	const nativeByPath = new Map<string, NativeIdentityRow>();
	const byNativePath = new Map<string, LayoutNode>();
	const bySourceNode = new Map<LayoutNode, string>();

	// The declaration identifier (often a quoted GUID) is not the Enfusion widget Name.
	// Prefer the explicit Name property. A non-GUID declaration identifier is
	// retained only for legacy layouts that really use it as their widget name.
	function NativeName(node: LayoutNode): string {
		const explicit = node.properties.find(property => property.name.toLowerCase() === "name");
		if (explicit) return explicit.value;
		if (node.sourceHasNoIdentifier) return "";
		const identifier = node.name.trim().replace(/^"|"$/g, "");
		if (/^\{[a-f0-9]{8,}\}$/i.test(identifier)) return "";
		return identifier;
	}

	function Visit(nodes: readonly LayoutNode[], parent: LayoutNode | null): void {
		for (const node of nodes) {
			const entry = { node, parent, name: NativeName(node) };
			entries.push(entry);
			if (entry.name) {
				const names = sourceByName.get(entry.name) ?? [];
				names.push(entry);
				sourceByName.set(entry.name, names);
			}
			Visit(node.children, node);
		}
	}
	Visit(roots, null);

	for (const row of rows) {
		if (!/^\d+(?:\.\d+)*$/.test(row.path) || nativeByPath.has(row.path)) continue;
		nativeByPath.set(row.path, row);
		const names = nativeByName.get(row.name) ?? [];
		names.push(row);
		nativeByName.set(row.name, names);
	}

	function ParentPath(path: string): string | null {
		const index = path.lastIndexOf(".");
		return index < 0 ? null : path.slice(0, index);
	}

	function Bind(entry: SourceEntry, row: NativeIdentityRow): boolean {
		if (!row.name || byNativePath.has(row.path) || bySourceNode.has(entry.node) || entry.name !== row.name) return false;
		const nativeParentPath = ParentPath(row.path);
		if (nativeParentPath !== null && !nativeByPath.has(nativeParentPath)) return false;
		const mappedParent = nativeParentPath === null ? null : byNativePath.get(nativeParentPath);
		if (nativeParentPath !== null && mappedParent !== entry.parent) return false;
		if (nativeParentPath === null && entry.parent !== null) return false;
		if (nativeParentPath !== null && entry.parent === null) return false;
		byNativePath.set(row.path, entry.node);
		bySourceNode.set(entry.node, row.path);
		return true;
	}

	const sorted = [...nativeByPath.values()].sort((a, b) => {
		const depth = a.path.split(".").length - b.path.split(".").length;
		return depth || a.path.localeCompare(b.path, undefined, { numeric: true });
	});
	// First anchor roots and source-unique/native-unique names, which survive index shifts.
	for (const row of sorted) {
		const candidates = sourceByName.get(row.name) ?? [];
		if (!row.name || candidates.length !== 1 || nativeByName.get(row.name)?.length !== 1) continue;
		Bind(candidates[0], row);
	}
	// Resolve repeated names only when their independently verified parent has a unique matching child.
	let progress = true;
	while (progress) {
		progress = false;
		for (const row of sorted) {
			if (byNativePath.has(row.path)) continue;
			const nativeParentPath = ParentPath(row.path);
			const parent = nativeParentPath === null ? null : byNativePath.get(nativeParentPath);
			if (nativeParentPath !== null && !parent) continue;
			const sourcePeers = (parent ? parent.children : roots).filter(node => NativeName(node) === row.name && !bySourceNode.has(node));
			const nativePeers = sorted.filter(item => !byNativePath.has(item.path) && ParentPath(item.path) === nativeParentPath && item.name === row.name);
			if (sourcePeers.length !== 1 || nativePeers.length !== 1) continue;
			const entry = { node: sourcePeers[0], parent: parent ?? null, name: row.name };
			if (Bind(entry, row)) progress = true;
		}
	}
	return {
		byNativePath, bySourceNode,
		unmatchedNative: nativeByPath.size - byNativePath.size,
		unmatchedSource: entries.length - bySourceNode.size
	};
}
