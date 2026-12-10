import type { LayoutNode } from "../model/LayoutTypes";
import type { NativeGeometryDifference, NativeGeometryReport } from "./NativeGeometryComparison";
import { BuildAuthoredGeometrySnapshot } from "./engine/GeometrySnapshot";

export interface NativeAttributionRow {
	path: string;
	name: string;
	kind: NativeGeometryDifference["kind"];
	rootPath: string;
	ancestorDivergencePath: string | null;
	classification: "first-observed-divergence" | "under-divergent-ancestor" | "unmatched-path";
	unresolvedAncestorPaths: string[];
	unresolvedIssues: string[];
	absoluteDelta: number | null;
	studio: NativeGeometryDifference["studio"];
	native: NativeGeometryDifference["native"];
	delta: NativeGeometryDifference["delta"];
}

export interface NativeAttributionGroup {
	rootPath: string;
	name: string;
	affectedPaths: number;
	unresolvedAffectedPaths: number;
	maxAbsoluteDelta: number | null;
}

export interface NativeAttributionReport {
	counts: { firstObserved: number; downstream: number; unmatched: number; unresolvedAffected: number };
	groups: NativeAttributionGroup[];
	rows: NativeAttributionRow[];
	unmappedWarnings: string[];
}

function Ancestors(path: string): string[] {
	const parts = path.split(".");
	const result: string[] = [];
	for (let i = 1; i <= parts.length; ++i)
		result.push(parts.slice(0, i).join("."));
	return result;
}

function Flatten(roots: readonly LayoutNode[]): Array<{ path: string; name: string; id: string }> {
	const result: Array<{ path: string; name: string; id: string }> = [];
	function Visit(nodes: readonly LayoutNode[], prefix: string): void {
		for (let i = 0; i < nodes.length; ++i) {
			const path = prefix ? `${prefix}.${i}` : String(i);
			result.push({ path, name: nodes[i].name, id: nodes[i].id });
			Visit(nodes[i].children, path);
		}
	}
	Visit(roots, "");
	return result;
}

/** Diagnostic attribution only. A divergent ancestor is not proof of causation. */
export function AttributeNativeDifferences(
	roots: readonly LayoutNode[],
	report: NativeGeometryReport,
	viewport: { width: number; height: number }
): NativeAttributionReport {
	const flat = Flatten(roots);
	const idToPaths = new Map<string, string[]>();
	const nameByPath = new Map<string, string>();
	for (const entry of flat) {
		const paths = idToPaths.get(entry.id) ?? [];
		paths.push(entry.path);
		idToPaths.set(entry.id, paths);
		nameByPath.set(entry.path, entry.name);
	}
	const issuesByPath = new Map<string, string[]>();
	const unmappedWarnings: string[] = [];
	const snapshot = BuildAuthoredGeometrySnapshot(roots, {
		x: 0, y: 0, width: viewport.width, height: viewport.height
	});
	for (const issue of snapshot.issues) {
		const paths = idToPaths.get(issue.id);
		const detail = `${issue.code}: ${issue.detail}`;
		if (!paths || paths.length !== 1) {
			unmappedWarnings.push(`${detail} (ambiguous or missing widget ID: ${issue.id})`);
			continue;
		}
		const existing = issuesByPath.get(paths[0]) ?? [];
		existing.push(detail);
		issuesByPath.set(paths[0], existing);
	}
	const divergentPaths = new Set(report.differences.map(item => item.path));
	const rows: NativeAttributionRow[] = report.differences.map(item => {
		const ancestors = Ancestors(item.path);
		const divergentAncestors = ancestors.slice(0, -1).filter(path => divergentPaths.has(path));
		const ancestorDivergencePath = divergentAncestors.at(-1) ?? null;
		const rootPath = divergentAncestors[0] ?? item.path;
		const unresolvedAncestorPaths = ancestors.filter(path => issuesByPath.has(path));
		const unresolvedIssues = unresolvedAncestorPaths.flatMap(path =>
			(issuesByPath.get(path) ?? []).map(issue => `${path}: ${issue}`));
		const absoluteDelta = item.delta
			? Math.max(...Object.values(item.delta).map(value => Math.abs(value))) : null;
		return {
			path: item.path, name: item.name, kind: item.kind, rootPath,
			ancestorDivergencePath,
			classification: item.kind !== "difference" ? "unmatched-path"
				: ancestorDivergencePath ? "under-divergent-ancestor" : "first-observed-divergence",
			unresolvedAncestorPaths, unresolvedIssues, absoluteDelta,
			studio: item.studio, native: item.native, delta: item.delta
		};
	});
	const groupsByPath = new Map<string, NativeAttributionGroup>();
	for (const row of rows) {
		let group = groupsByPath.get(row.rootPath);
		if (!group) {
			group = { rootPath: row.rootPath, name: nameByPath.get(row.rootPath) ?? row.name,
				affectedPaths: 0, unresolvedAffectedPaths: 0, maxAbsoluteDelta: null };
			groupsByPath.set(row.rootPath, group);
		}
		++group.affectedPaths;
		if (row.unresolvedIssues.length) ++group.unresolvedAffectedPaths;
		if (row.absoluteDelta !== null)
			group.maxAbsoluteDelta = Math.max(group.maxAbsoluteDelta ?? 0, row.absoluteDelta);
	}
	const groups = [...groupsByPath.values()].sort((a, b) =>
		b.affectedPaths - a.affectedPaths || a.rootPath.localeCompare(b.rootPath));
	return {
		counts: {
			firstObserved: rows.filter(row => row.classification === "first-observed-divergence").length,
			downstream: rows.filter(row => row.classification === "under-divergent-ancestor").length,
			unmatched: rows.filter(row => row.classification === "unmatched-path").length,
			unresolvedAffected: rows.filter(row => row.unresolvedIssues.length > 0).length
		},
		groups, rows, unmappedWarnings
	};
}
