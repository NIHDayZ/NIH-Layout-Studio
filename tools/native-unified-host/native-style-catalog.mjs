/** Read-only catalog of the vanilla widget stylesheet registered in the active native project. */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const VANILLA_STYLE_RESOURCE = 'gui/looknfeel/dayzwidgets.styles';

/** Parses only class/name metadata, never guesses style values or inheritance. */
export function ParseNativeWidgetStyleNames(xml) {
	if (typeof xml !== 'string' || xml.length > 8 * 1024 * 1024 || !/<WidgetStyles(?:\s|>)/i.test(xml) || /<!DOCTYPE|<!ENTITY/i.test(xml))
		throw new Error('Unsupported vanilla stylesheet');
	const styles = [];
	const widgetPattern = /<Widget\s+Name="([^"]+)"\s*>([\s\S]*?)<\/Widget\s*>/gi;
	for (const widget of xml.matchAll(widgetPattern)) {
		const widgetType = widget[1];
		for (const style of widget[2].matchAll(/<Style\s+[^>]*\bName="([^"]+)"[^>]*>/gi)) {
			const name = style[1];
			if (name && widgetType)
				styles.push({ name, widgetType, source: 'vanilla' });
		}
	}
	if (!styles.length)
		throw new Error('No widget styles parsed from the registered vanilla stylesheet');
	return styles;
}

export async function ReadRegisteredVanillaStyles(projectPath) {
	const project = await readFile(projectPath, 'utf8');
	if (!project.toLowerCase().includes(`"${VANILLA_STYLE_RESOURCE.toLowerCase()}"`))
		throw new Error('Vanilla stylesheet is not registered in the native project');
	const stylesheet = await readFile(join(dirname(projectPath), ...VANILLA_STYLE_RESOURCE.split('/')), 'utf8');
	return { sourcePath: VANILLA_STYLE_RESOURCE, styles: ParseNativeWidgetStyleNames(stylesheet) };
}
