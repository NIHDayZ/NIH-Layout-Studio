// Minimal deterministic effect runner for the viewport's async lifecycle. It
// executes the production component and handlers; browser paint remains manual.
const current = Symbol.for("nih.test.native-viewport-runner");
export const jsx = (type, props) => ({ type, props });
export const jsxs = jsx;
export const Fragment = Symbol.for("nih.test.fragment");
export function useState(initial) {
	const runner = globalThis[current], index = runner.index++;
	if (!(index in runner.slots)) runner.slots[index] = typeof initial === "function" ? initial() : initial;
	return [runner.slots[index], value => {
		if (!runner.mounted) { ++runner.lateUpdates; return; }
		runner.slots[index] = typeof value === "function" ? value(runner.slots[index]) : value;
		runner.dirty = true;
	}];
}
export function useRef(initial) {
	const runner = globalThis[current], index = runner.index++;
	return runner.slots[index] ??= { current: initial };
}
export function useEffect(effect, deps) {
	const runner = globalThis[current], index = runner.index++, previous = runner.slots[index];
	if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
		runner.effects.push(() => {
			previous?.cleanup?.();
			runner.slots[index] = { deps, cleanup: effect() };
		});
	}
}
export function useSyncExternalStore(subscribe, getSnapshot) {
	const runner = globalThis[current];
	useEffect(() => subscribe(() => { runner.dirty = true; }), [subscribe]);
	return getSnapshot();
}
export function Mount(Component, props) {
	const runner = { slots: [], effects: [], index: 0, mounted: true, lateUpdates: 0, dirty: true, tree: null, props };
	runner.flush = () => {
		for (let attempts = 0; runner.dirty; ++attempts) {
			if (attempts > 20) throw new Error("Effect render loop");
			runner.dirty = false;
			runner.index = 0;
			globalThis[current] = runner;
			runner.tree = Component(runner.props);
			delete globalThis[current];
			runner.effects.splice(0).forEach(effect => effect());
		}
	};
	runner.unmount = () => {
		runner.slots.forEach(slot => slot?.cleanup?.());
		runner.mounted = false;
	};
	runner.flush();
	return runner;
}
export function Elements(tree, predicate) {
	if (!tree || typeof tree !== "object") return [];
	if (Array.isArray(tree)) return tree.flatMap(child => Elements(child, predicate));
	return [...(predicate(tree) ? [tree] : []), ...Elements(tree.props?.children, predicate)];
}
