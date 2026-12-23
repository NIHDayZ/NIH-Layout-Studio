/** Returns a copy with one item moved by offset; out-of-range moves return the original array. */
export function MoveItem<T>(items: T[], index: number, offset: number): T[] {
	const target = index + offset;
	if (index < 0 || index >= items.length || target < 0 || target >= items.length)
		return items;
	const next = [...items];
	const [item] = next.splice(index, 1);
	next.splice(target, 0, item);
	return next;
}

/**
 * Inserts an item where the remembered order expects it, so a dependency that
 * loads late does not end up below mods it was listed above.
 */
export function InsertInRememberedOrder<T extends { id: string }>(items: T[], item: T, rememberedIds: string[]): T[] {
	const rank = rememberedIds.indexOf(item.id);
	if (rank < 0)
		return [...items, item];
	const position = items.findIndex((candidate) => rememberedIds.indexOf(candidate.id) > rank);
	if (position < 0)
		return [...items, item];
	return [...items.slice(0, position), item, ...items.slice(position)];
}
