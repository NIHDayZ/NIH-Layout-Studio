import type { LayoutNode } from "../model/LayoutTypes";
import { BuildAuthoredGeometrySnapshot } from "./engine/GeometrySnapshot";

export interface NativeBridgeRect {
	path: string;
	name: string;
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface NativeGeometryDifference {
	path: string;
	name: string;
	kind: "difference" | "native-only" | "studio-only";
	delta?: { x: number; y: number; width: number; height: number };
	native?: NativeBridgeRect;
	studio?: NativeBridgeRect;
}

export interface NativeGeometryReport {
	nativeCount: number;
	studioCount: number;
	matchedCount: number;
	withinTolerance: number;
	differences: NativeGeometryDifference[];
	issues: string[];
}

function CollectPaths(roots: readonly LayoutNode[]): Array<{ path: string; name: string }> {
	const paths: Array<{ path: string; name: string }> = [];
	function Visit(nodes: readonly LayoutNode[], prefix: string) {
		for (let i = 0; i < nodes.length; ++i) {
			const path = prefix ? `${prefix}.${i}` : String(i);
			paths.push({ path, name: nodes[i].name });
			Visit(nodes[i].children, path);
		}
	}
	Visit(roots, "");
	return paths;
}

function FiniteRect(rect: NativeBridgeRect): boolean {
	return [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite);
}

/** Uses Studio's existing authored snapshot, not a new layout solver. Paths are structural, not names or widget IDs. */
export function CompareNativeGeometry(
	roots: readonly LayoutNode[],
	nativeNodes: readonly NativeBridgeRect[],
	viewport: { width: number; height: number },
	tolerance = 1
): NativeGeometryReport {
	if (![viewport.width, viewport.height, tolerance].every(Number.isFinite)
		|| viewport.width <= 0 || viewport.height <= 0 || tolerance < 0)
		throw new Error("Viewport must be positive and tolerance must be nonnegative");

	const snapshot = BuildAuthoredGeometrySnapshot(roots, {
		x: 0, y: 0, width: viewport.width, height: viewport.height
	});
	const paths = CollectPaths(roots);
	if (paths.length !== snapshot.entries.length)
		throw new Error("Studio snapshot count differs from the authored node tree");

	const studio = new Map<string, NativeBridgeRect>();
	for (let i = 0; i < paths.length; ++i) {
		const rect = snapshot.entries[i].absoluteRect;
		studio.set(paths[i].path, { ...paths[i], ...rect });
	}
	const native = new Map<string, NativeBridgeRect>();
	const issues = snapshot.issues.map(issue => `${issue.code}: ${issue.detail}`);
	for (const rect of nativeNodes) {
		if (!/^(0|[1-9]\d*)(\.(0|[1-9]\d*))*$/.test(rect.path) || !FiniteRect(rect)) {
			issues.push(`Invalid native rectangle at path '${rect.path}'`);
			continue;
		}
		if (native.has(rect.path)) {
			issues.push(`Duplicate native path '${rect.path}'`);
			continue;
		}
		native.set(rect.path, rect);
	}
	const differences: NativeGeometryDifference[] = [];
	let matchedCount = 0;
	let withinTolerance = 0;
	for (const [path, local] of studio) {
		const remote = native.get(path);
		if (!remote) {
			differences.push({ path, name: local.name, kind: "studio-only", studio: local });
			continue;
		}
		++matchedCount;
		const delta = {
			x: local.x - remote.x,
			y: local.y - remote.y,
			width: local.width - remote.width,
			height: local.height - remote.height
		};
		if (Object.values(delta).every(value => Math.abs(value) <= tolerance)) ++withinTolerance;
		else differences.push({ path, name: local.name, kind: "difference", native: remote, studio: local, delta });
	}
	for (const [path, remote] of native) {
		if (!studio.has(path))
			differences.push({ path, name: remote.name, kind: "native-only", native: remote });
	}
	return { nativeCount: native.size, studioCount: studio.size, matchedCount, withinTolerance, differences, issues };
}
