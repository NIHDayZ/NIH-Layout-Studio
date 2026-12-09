import type { ProjectWorkspaceModel } from "./ProjectTypes";

const INVALID = new Set(["gui", "dz", "bin", "core", "graphics", "languagecore", "system", "scripts"]);
const NAMESPACE = /^[a-zA-Z][a-zA-Z0-9_-]{0,95}$/;

/** Browser never supplies physical filesystem paths to the native service. */
export function GetNativeResourceNamespaces(project: ProjectWorkspaceModel | null, dependencies: readonly ProjectWorkspaceModel[]): string[] {
	const result = new Map<string, string>();
	function Add(name: string | undefined) {
		if (!name || !NAMESPACE.test(name) || INVALID.has(name.toLowerCase())) return;
		result.set(name.toLowerCase(), name);
	}
	function FromWorkspace(workspace: ProjectWorkspaceModel | null) {
		if (!workspace) return;
		Add(workspace.name);
		for (const imageSet of workspace.imageSets.values()) {
			const paths = [imageSet.texturePath, ...(imageSet.textures ?? []).map(item => item.path)];
			for (const path of paths) {
				const normalized = (path ?? "").replace(/^\{[0-9a-f]+\}/i, "").replace(/\\/g, "/");
				const parts = normalized.split("/");
				if (parts.length > 1) Add(parts[0]);
			}
		}
	}
	FromWorkspace(project);
	for (const dependency of dependencies) FromWorkspace(dependency);
	return [...result.values()].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}
