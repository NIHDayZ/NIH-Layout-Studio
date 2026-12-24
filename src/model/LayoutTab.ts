import type { LayoutDocument, LayoutNode } from "./LayoutTypes";

/** Everything that belongs to one open layout rather than to the workspace. */
export interface LayoutTab {
	id: string;
	fileName: string;
	projectPath: string | null;
	source: string;
	savedSource: string;
	document: LayoutDocument;
	selected: LayoutNode | null;
	selectedIds: string[];
	undoStack: LayoutDocument[];
	redoStack: LayoutDocument[];
	sourcePreserving: boolean;
	fileHandle: any | null;
	parseError: string | null;
}

export function IsTabDirty(tab: Pick<LayoutTab, "source" | "savedSource">): boolean {
	return tab.source !== tab.savedSource;
}

/** Folder shown beside a file name that more than one open tab shares. */
export function GetTabFolder(tab: Pick<LayoutTab, "fileName" | "projectPath">, tabs: readonly Pick<LayoutTab, "fileName">[]): string | null {
	const name = tab.fileName.toLowerCase();
	if (!tab.projectPath || tabs.filter((item) => item.fileName.toLowerCase() === name).length < 2)
		return null;
	return tab.projectPath.split("/").slice(0, -1).pop() ?? null;
}

/** Finds the tab that already shows this file, so one file is never open twice. */
export async function FindOpenTab(tabs: readonly LayoutTab[], projectPath: string | null, fileHandle: any | null): Promise<LayoutTab | null> {
	for (const tab of tabs) {
		if (projectPath && tab.projectPath?.toLowerCase() === projectPath.toLowerCase())
			return tab;
		if (fileHandle && tab.fileHandle && (fileHandle === tab.fileHandle || await fileHandle.isSameEntry?.(tab.fileHandle)))
			return tab;
	}
	return null;
}
