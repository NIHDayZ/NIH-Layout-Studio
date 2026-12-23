export interface LayoutProperty {
	name: string;
	value: string;
	rawName: string;
	rawValue: string;
	line: number;
	startColumn?: number;
	endColumn?: number;
	valueStartColumn?: number;
	valueEndColumn?: number;
}

export interface LayoutNode {
	id: string;
	type: string;
	name: string;
	properties: LayoutProperty[];
	children: LayoutNode[];
	/** Parsed non-renderable class blocks (for example ScriptParamsClass).
	 * These retain source provenance but never occupy widget child slots. */
	sourceAuxiliaryBlocks?: LayoutNode[];
	line: number;
	/** True only for source declarations without a leading ID/name token.
	 * In that case node.name is the friendly Name property or a synthetic
	 * UI lookup label, and must never be serialized as a declaration token. */
	sourceHasNoIdentifier?: boolean;
	/** Original containing child-group opening line; optional for synthesized nodes. */
	sourceGroupLine?: number;
	/** Parent node ID at parse time; stops stale source coordinates after reparenting. */
	sourceGroupParentId?: string;
}

export interface LayoutDocument {
	roots: LayoutNode[];
	source: string;
}

export interface LayoutProblem {
	type: "format" | "duplicate" | "parse" | "resource";
	severity: "warning" | "error";
	line: number;
	message: string;
	detail?: string;
	canNormalize?: boolean;
}
