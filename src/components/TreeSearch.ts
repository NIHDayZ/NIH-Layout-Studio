import type { LayoutNode } from "../model/LayoutTypes";

export interface TreeFilter {
	/** Matching widgets in tree order. */
	matches: LayoutNode[];
	matchIds: Set<string>;
	/** Matches plus the parents needed to reach them. */
	visibleIds: Set<string>;
}

export function GetWidgetDisplayName(node: LayoutNode): string {
	const name = node.properties.find((property) => property.name.toLowerCase() === "name")?.value?.trim();
	return name?.replace(/^"(.*)"$/, "$1") || node.name;
}

/** Finds widgets whose name or type contains every word of the query; null when the query is empty. */
export function FilterTree(nodes: LayoutNode[], query: string): TreeFilter | null {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	if (words.length === 0)
		return null;
	const filter: TreeFilter = { matches: [], matchIds: new Set(), visibleIds: new Set() };
	function Visit(node: LayoutNode): boolean {
		const text = `${GetWidgetDisplayName(node)} ${node.type.replace(/Class$/, "")}`.toLowerCase();
		const isMatch = words.every((word) => text.includes(word));
		if (isMatch) {
			filter.matches.push(node);
			filter.matchIds.add(node.id);
		}
		let isVisible = isMatch;
		for (const child of node.children)
			isVisible = Visit(child) || isVisible;
		if (isVisible)
			filter.visibleIds.add(node.id);
		return isVisible;
	}
	for (const node of nodes)
		Visit(node);
	return filter;
}
