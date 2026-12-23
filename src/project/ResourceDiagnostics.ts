import type { LayoutNode, LayoutProblem } from "../model/LayoutTypes";
import type { ProjectWorkspaceModel } from "./ProjectTypes";
import { FindAtlasSource, FindFile, ResolveProjectBitmapFont, ResolveProjectFont, ResolveProjectSdfFont, ResolveProjectWidgetStyle } from "./ProjectWorkspace";

type ResourceKind = "Image" | "Imageset" | "Style" | "Font";

interface MissingResource {
	kind: ResourceKind;
	reference: string;
	line: number;
	widgetName: string;
	count: number;
}

const IMAGE_PROPERTY = /^(image[0-7]|imagetexture)$/i;

function CleanReference(value: string) {
	return value.trim().replace(/^"|"$/g, "").trim().replace(/^\{[0-9a-f]+\}/i, "").replace(/\\/g, "/").replace(/^\//, "");
}

/** Mod folder of a path such as NIH_UI_Assets/GUI/icon.edds; null for bare names and vanilla gui/ paths. */
function GetModNamespace(reference: string): string | null {
	const slash = reference.indexOf("/");
	const namespace = slash > 0 ? reference.slice(0, slash) : "";
	return namespace && namespace.toLowerCase() !== "gui" ? namespace : null;
}

function HasNamespace(workspace: ProjectWorkspaceModel, namespace: string) {
	const wanted = namespace.toLowerCase();
	return workspace.name.toLowerCase() === wanted || workspace.files.some((file) => file.path.toLowerCase().startsWith(`${wanted}/`));
}

const IMAGE_EXTENSIONS = [".edds", ".paa", ".png", ".tga", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg"];
const FONT_EXTENSIONS = [".fnt", ".ttf", ".otf"];

/**
 * Enfusion resolves Mod/path/file inside that mod only, so the same relative path
 * in another mod does not count. Any known extension is accepted because layouts
 * may name a cooked texture whose source image is what the folder contains.
 */
function HasModFile(workspace: ProjectWorkspaceModel, namespace: string, reference: string, extensions: string[]) {
	const path = reference.toLowerCase();
	const candidates = [path];
	if (workspace.name.toLowerCase() === namespace.toLowerCase())
		candidates.push(path.slice(namespace.length + 1));
	return candidates.some((candidate) => {
		const known = extensions.find((extension) => candidate.endsWith(extension));
		const base = known ? candidate.slice(0, -known.length) : candidate;
		return workspace.filesByPath.has(candidate) || extensions.some((extension) => workspace.filesByPath.has(`${base}${extension}`));
	});
}

function HasImage(workspace: ProjectWorkspaceModel, reference: string) {
	const namespace = GetModNamespace(reference);
	if (namespace)
		return HasModFile(workspace, namespace, reference, IMAGE_EXTENSIONS);
	return !!FindFile(workspace.files, reference) || !!FindAtlasSource(workspace.files, reference);
}

function HasFont(workspace: ProjectWorkspaceModel, reference: string) {
	const namespace = GetModNamespace(reference);
	if (namespace)
		return HasModFile(workspace, namespace, reference, FONT_EXTENSIONS);
	if (ResolveProjectBitmapFont(workspace, reference) || ResolveProjectSdfFont(workspace, reference) || ResolveProjectFont(workspace, reference))
		return true;
	// A font the preview cannot decode is still present, so it is not a missing dependency.
	const base = reference.replace(/\.(fnt|ttf|otf|woff2?)$/i, "");
	return FONT_EXTENSIONS.some((extension) => !!FindFile(workspace.files, `${base}${extension}`));
}

/**
 * Lists images, styles and fonts that no loaded root contains, one entry per resource.
 * Resources that may be vanilla are grouped while the vanilla GUI is not loaded.
 * nativeStyles is the vanilla style catalog from the native service, when it is running.
 */
export function FindMissingResources(nodes: LayoutNode[], project: ProjectWorkspaceModel | null, dependencies: ProjectWorkspaceModel[], vanilla: ProjectWorkspaceModel | null, nativeStyles: ReadonlyArray<{ name: string; widgetType: string }> = []): LayoutProblem[] {
	const workspaces = [project, ...dependencies, vanilla].filter((workspace): workspace is ProjectWorkspaceModel => !!workspace);
	if (workspaces.length === 0)
		return [];
	const StyleKey = (widgetType: string, name: string) => `${widgetType.replace(/Class$/i, "")}:${name}`.toLowerCase();
	const nativeStyleKeys = new Set(nativeStyles.map((style) => StyleKey(style.widgetType, style.name)));
	const checked = new Map<string, MissingResource | null>();

	function Check(kind: ResourceKind, reference: string, scope: string, node: LayoutNode, line: number, exists: (workspace: ProjectWorkspaceModel) => boolean) {
		const key = `${kind}:${scope}:${reference.toLowerCase()}`;
		const known = checked.get(key);
		if (known)
			known.count += 1;
		if (known !== undefined)
			return;
		checked.set(key, workspaces.some(exists) ? null : { kind, reference, line, widgetName: node.name, count: 1 });
	}

	function CheckImage(reference: string, node: LayoutNode, line: number) {
		const match = reference.match(/^set:\s*(\S*)\s*image:\s*(.*)$/i);
		if (!match) {
			Check("Image", reference, "", node, line, (workspace) => HasImage(workspace, reference));
			return;
		}
		const setName = match[1].toLowerCase();
		const imageName = match[2].trim().toLowerCase();
		if (!setName || !imageName)
			return;
		const FindSet = (workspace: ProjectWorkspaceModel) => workspace.imageSets.get(setName) ?? workspace.imageSetAliases.get(setName);
		if (workspaces.some(FindSet))
			Check("Image", `${match[2].trim()} (imageset ${match[1]})`, "", node, line, (workspace) => !!FindSet(workspace)?.images.has(imageName));
		else
			Check("Imageset", match[1], "", node, line, () => false);
	}

	function Scan(node: LayoutNode) {
		for (const property of node.properties) {
			const reference = CleanReference(property.value);
			if (!reference)
				continue;
			const name = property.name.toLowerCase();
			if (IMAGE_PROPERTY.test(name))
				CheckImage(reference, node, property.line);
			else if (name === "style" && nativeStyleKeys.has(StyleKey(node.type, reference)))
				continue;
			else if (name === "style")
				Check("Style", reference, node.type, node, property.line, (workspace) => !!ResolveProjectWidgetStyle(workspace, node.type, reference));
			else if (name === "font")
				Check("Font", reference, "", node, property.line, (workspace) => HasFont(workspace, reference));
		}
		for (const child of node.children)
			Scan(child);
	}
	for (const node of nodes)
		Scan(node);

	const problems: LayoutProblem[] = [];
	const possiblyVanilla: MissingResource[] = [];
	for (const missing of checked.values()) {
		if (!missing)
			continue;
		const namespace = missing.kind === "Image" || missing.kind === "Font" ? GetModNamespace(missing.reference) : null;
		const canBeVanilla = !namespace && !missing.reference.includes("(imageset ") && !(missing.kind === "Style" && nativeStyles.length > 0);
		if (!vanilla && canBeVanilla) {
			possiblyVanilla.push(missing);
			continue;
		}
		const unloadedMod = !!namespace && !workspaces.some((workspace) => HasNamespace(workspace, namespace));
		problems.push({
			type: "resource",
			severity: "warning",
			line: missing.line,
			message: unloadedMod ? `${missing.kind} needs a mod that isn't loaded: ${namespace}` : `${missing.kind} not found in any loaded resources`,
			detail: `${missing.reference}\nUsed by ${missing.widgetName}${missing.count > 1 ? ` and ${missing.count - 1} more` : ""}`
		});
	}
	if (possiblyVanilla.length > 0) {
		problems.push({
			type: "resource",
			severity: "warning",
			line: Math.min(...possiblyVanilla.map((missing) => missing.line)),
			message: `${possiblyVanilla.length} resource${possiblyVanilla.length === 1 ? "" : "s"} not found. Load the vanilla GUI to tell vanilla resources from missing mods.`,
			detail: possiblyVanilla.map((missing) => `${missing.kind} ${missing.reference}`).join("\n")
		});
	}
	return problems.sort((a, b) => a.line - b.line);
}
