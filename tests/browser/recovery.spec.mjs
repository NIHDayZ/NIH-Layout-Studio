import { test, expect } from "@playwright/test";

const Layout = (name) => `FrameWidgetClass ${name} {\n position 0 0\n size 1 1\n}\n`;
const Tab = (page, name) => page.locator(".nih-document-tab").filter({ hasText: name });
const Open = (page, name) => Tab(page, name).locator(".nih-document-open").click();
const Source = (page) => page.getByLabel("Layout source");
const Recovery = (page) => page.getByRole("region", { name: "Unsaved work" });
const ReadDisk = (page, name) => page.evaluate(async (file) => {
	const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("NIH_Test");
	return await (await (await folder.getFileHandle(file)).getFile()).text();
}, name);
const WriteDisk = (page, files) => page.evaluate(async (entries) => {
	const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("NIH_Test", { create: true });
	for (const [name, text] of Object.entries(entries)) {
		const writable = await (await folder.getFileHandle(name, { create: true })).createWritable();
		await writable.write(text);
		await writable.close();
	}
}, files);

// Real browser file handles, so storing them between visits is tested too.
async function EditTwoLayouts(context) {
	await context.addInitScript(() => {
		window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("NIH_Test");
		FileSystemHandle.prototype.requestPermission = async () => localStorage.getItem("deny") ? "denied" : "granted";
	});
	const page = await context.newPage();
	await page.goto("/");
	await WriteDisk(page, { "a.layout": Layout("Alpha"), "b.layout": Layout("Beta") });
	await page.locator(".welcome-action", { hasText: "Open Project (Source)" }).click();
	await page.getByRole("tab", { name: "Code" }).click();
	await expect(Tab(page, "a.layout")).toHaveCount(1);
	await Source(page).fill(Layout("AlphaEdited"));
	await page.getByRole("tab", { name: "Project" }).click();
	await page.locator(".project-row", { hasText: "b.layout" }).click();
	await expect(Source(page)).toHaveValue(Layout("Beta"));
	await Source(page).fill(Layout("BetaEdited"));
	await page.waitForTimeout(900);
	return page;
}

// Closing without beforeunload is what a crash looks like to the next window.
async function Crash(page) {
	const context = page.context();
	await page.close();
	const next = await context.newPage();
	await next.goto("/");
	return next;
}

test("unsaved tabs come back with their project after a crash and still save to their files", async ({ context }) => {
	const page = await Crash(await EditTwoLayouts(context));
	await expect(Recovery(page)).toContainText("a.layout, b.layout");
	await Recovery(page).getByRole("button", { name: "Restore" }).click();
	await expect(page.locator(".nih-document-tab .nih-unsaved-dot")).toHaveCount(2);
	await page.getByRole("tab", { name: "Code" }).click();
	await Open(page, "a.layout");
	await expect(Source(page)).toHaveValue(Layout("AlphaEdited"));
	await page.keyboard.press("Control+s");
	await expect(page.locator(".nih-document-tab .nih-unsaved-dot")).toHaveCount(1);
	expect(await ReadDisk(page, "a.layout")).toBe(Layout("AlphaEdited"));
	expect(await ReadDisk(page, "b.layout")).toBe(Layout("Beta"));
	// Only what is still unsaved is offered after a second crash.
	await page.waitForTimeout(900);
	const again = await Crash(page);
	await expect(Recovery(again)).toContainText("b.layout");
	await expect(Recovery(again)).not.toContainText("a.layout");
});

test("a file changed on disk since is never overwritten by a restored tab", async ({ context }) => {
	const page = await Crash(await EditTwoLayouts(context));
	await WriteDisk(page, { "b.layout": Layout("BetaFromElsewhere") });
	await Recovery(page).getByRole("button", { name: "Restore" }).click();
	const note = page.getByRole("dialog", { name: "Restored as separate copies" });
	await expect(note).toContainText("b.layout changed on disk");
	await note.getByRole("button", { name: "OK" }).click();
	await page.getByRole("tab", { name: "Code" }).click();
	await Open(page, "b.recovered.layout");
	await expect(Source(page)).toHaveValue(Layout("BetaEdited"));
	const download = page.waitForEvent("download");
	await page.keyboard.press("Control+s");
	expect((await download).suggestedFilename()).toBe("b.recovered.layout");
	expect(await ReadDisk(page, "b.layout")).toBe(Layout("BetaFromElsewhere"));
});

test("work survives when file access is refused", async ({ context }) => {
	const page = await Crash(await EditTwoLayouts(context));
	await page.evaluate(() => localStorage.setItem("deny", "1"));
	await Recovery(page).getByRole("button", { name: "Restore" }).click();
	await expect(page.getByRole("dialog")).toContainText("could not be opened from disk");
	await expect(page.locator(".nih-document-tab")).toHaveCount(2);
});

test("work open in another window is not offered, and discarding asks first", async ({ context }) => {
	const first = await EditTwoLayouts(context);
	const second = await context.newPage();
	await second.goto("/");
	await second.waitForTimeout(1500);
	await expect(Recovery(second)).toHaveCount(0);
	await second.close();
	const page = await Crash(first);
	await Recovery(page).getByRole("button", { name: "Discard…" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
	await expect(Recovery(page)).toHaveCount(1);
	await Recovery(page).getByRole("button", { name: "Discard…" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Discard", exact: true }).click();
	await expect(Recovery(page)).toHaveCount(0);
	await page.reload();
	await page.waitForTimeout(1500);
	await expect(Recovery(page)).toHaveCount(0);
});
