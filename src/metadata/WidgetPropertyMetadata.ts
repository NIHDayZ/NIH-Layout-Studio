import type { LayoutProperty } from "../model/LayoutTypes";
import type { WidgetPropertySchema } from "../schema/WidgetSchema";

/** A complete catalog must be explicitly attested; it is NEVER inferred from the renderer. */
export interface WidgetPropertyCatalog {
	widgetType: string;
	complete: boolean;
	provider: "native-reflection" | "verified-reference";
	properties: WidgetPropertySchema[];
}

export type PropertyRecognition = "recognized" | "unverified" | "unknown";

export interface ClassifiedProperty {
	property: LayoutProperty;
	state: PropertyRecognition;
	definition?: WidgetPropertySchema;
	provenance: "native-reflection" | "verified-reference" | "workbench" | "api" | "verified-layout" | "layout-studio" | "none";
}

/** Keeps the source object intact. No type guessing and no serialization occurs here. */
export function ClassifyWidgetProperties(
	widgetType: string,
	properties: readonly LayoutProperty[],
	fallback: readonly WidgetPropertySchema[],
	catalog?: WidgetPropertyCatalog
): ClassifiedProperty[] {
	const matchingCatalog = catalog?.widgetType.toLowerCase() === widgetType.toLowerCase() ? catalog : undefined;
	const known = new Map<string, { definition: WidgetPropertySchema; provenance: ClassifiedProperty["provenance"]; verified: boolean }>();
	for (const definition of (matchingCatalog?.complete ? [] : fallback)) {
		const key = definition.name.toLowerCase();
		const verified = definition.source !== "layout-studio";
		known.set(key, { definition, provenance: definition.source, verified });
	}
	if (matchingCatalog) {
		for (const definition of matchingCatalog.properties) {
			known.set(definition.name.toLowerCase(), {
				definition,
				provenance: matchingCatalog.provider,
				verified: true
			});
		}
	}
	return properties.map((property) => {
		const entry = known.get(property.name.toLowerCase());
		if (entry?.verified)
			return { property, state: "recognized" as const, definition: entry.definition, provenance: entry.provenance };
		// Never claim an unknown property when metadata coverage for this class is incomplete.
		if (!matchingCatalog?.complete)
			return { property, state: "unverified" as const, definition: entry?.definition, provenance: entry?.provenance ?? "none" };
		return { property, state: "unknown" as const, provenance: "none" as const };
	});
}
