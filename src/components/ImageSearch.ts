import type { ResolvedImageResource } from "../project/ProjectTypes";

export interface ImageChoice {
	setName: string;
	imageName: string;
}

export interface ImageMatch extends ImageChoice {
	preview?: ResolvedImageResource;
}

interface SearchableSet {
	setName: string;
	images: { name: string; preview?: ResolvedImageResource }[];
}

/** Every word must appear in the image or imageset name. Image names that start with the query come first. */
export function FilterImages(options: readonly SearchableSet[], query: string, setName = ""): ImageMatch[] {
	const text = query.trim().toLowerCase();
	const words = text.split(/\s+/).filter(Boolean);
	const matches: ImageMatch[] = [];
	for (const option of options) {
		if (setName && option.setName !== setName)
			continue;
		for (const image of option.images) {
			const name = `${option.setName} ${image.name}`.toLowerCase();
			if (words.every((word) => name.includes(word)))
				matches.push({ setName: option.setName, imageName: image.name, preview: image.preview });
		}
	}
	if (!text)
		return matches;
	const Rank = (item: ImageMatch) => item.imageName.toLowerCase().startsWith(text) ? 0 : 1;
	return matches.sort((a, b) => Rank(a) - Rank(b));
}
