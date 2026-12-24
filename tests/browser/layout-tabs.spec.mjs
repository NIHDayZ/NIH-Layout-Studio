import { test, expect } from "@playwright/test";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const Layout = (name) => `FrameWidgetClass ${name} {\n position 0 0\n size 1 1\n {\n  TextWidgetClass ${name}Text {\n   position 0 0\n   size 100 20\n  }\n }\n}\n`;
const Tab = (page, name) => page.locator(".nih-document-tab").filter({ hasText: name });
const Open = (page, name) => Tab(page, name).locator(".nih-document-open");
const Source = (page) => page.getByLabel("Layout source");

// Stands in for the File System Access API: files live in window.disk, and writes can be slowed.
async function MockProjectFolder(page, files) {
	await page.addInitScript((initial) => {
		window.disk={...initial};
		window.writeDelay=0;
		window.writes=[];
		const FileHandle=(name)=>({
			kind:"file",name,
			isSameEntry:async (other)=>other.name===name,
			getFile:async ()=>new File([window.disk[name]],name),
			createWritable:async ()=>({
				write:async (text)=>{ await new Promise((done)=>setTimeout(done,window.writeDelay)); window.disk[name]=text; window.writes.push(name); },
				close:async ()=>{}
			})
		});
		const layouts={kind:"directory",name:"layouts",async *entries(){ for(const name of Object.keys(initial)) yield [name,FileHandle(name)]; }};
		layouts.values=async function*(){ for await(const [,handle] of layouts.entries()) yield handle; };
		const root={kind:"directory",name:"NIH_Test",isSameEntry:async ()=>false,async *entries(){ yield ["layouts",layouts]; }};
		root.values=async function*(){ yield layouts; };
		window.showDirectoryPicker=async ()=>root;
		window.showOpenFilePicker=async ()=>[FileHandle(Object.keys(initial)[1])];
	}, files);
	await page.goto("/");
	await page.locator(".welcome-action",{hasText:"Open Project (Source)"}).click();
	await expect(Tab(page,"a.layout")).toHaveCount(1);
	await page.getByRole("tab",{name:"Project"}).click();
	await page.getByRole("tab",{name:"Code"}).click();
}

const Files = { "a.layout": Layout("Alpha"), "b.layout": Layout("Beta") };

test("each tab keeps its own source, undo history and selection",async ({page})=>{
	await MockProjectFolder(page,Files);
	await Source(page).fill(Files["a.layout"]+"// edited\n");
	await page.locator(".project-row",{hasText:"b.layout"}).click();
	await expect(Source(page)).toHaveValue(Files["b.layout"]);
	await page.getByRole("tab",{name:"Hierarchy"}).click();
	await page.locator(".tree-row-main",{hasText:"BetaText"}).click();
	await page.keyboard.press("Delete");
	await expect(page.locator(".tree-row")).toHaveCount(1);
	await Open(page,"a.layout").click();
	await expect(Source(page)).toHaveValue(Files["a.layout"]+"// edited\n");
	await expect(page.getByRole("button",{name:"Undo"})).toBeDisabled();
	await page.locator(".tree-row-main",{hasText:"AlphaText"}).click();
	await Open(page,"b.layout").click();
	await page.getByRole("button",{name:"Undo"}).click();
	await expect(Source(page)).toHaveValue(Files["b.layout"]);
	await Open(page,"a.layout").click();
	await expect(page.locator(".tree-row.selected")).toContainText("AlphaText");
	await expect(page.locator(".nih-document-tab .nih-unsaved-dot")).toHaveCount(1);
});

test("a file already open is shown again instead of opened twice",async ({page})=>{
	await MockProjectFolder(page,Files);
	await page.locator(".project-row",{hasText:"b.layout"}).dblclick();
	await expect(Tab(page,"b.layout")).toHaveCount(1);
	await Source(page).fill("unsaved work");
	await page.locator(".project-row",{hasText:"a.layout"}).click();
	await expect(Source(page)).toHaveValue(Files["a.layout"]);
	// The same file picked through the file dialog must not replace unsaved work either.
	await page.locator(".toolbar-menu summary",{hasText:"File"}).click();
	await page.getByRole("button",{name:/Layout \(Source\)/}).click();
	await expect(Source(page)).toHaveValue("unsaved work");
	await expect(page.locator(".nih-document-tab")).toHaveCount(2);
});

test("a save that finishes after switching tabs only marks its own tab saved",async ({page})=>{
	await MockProjectFolder(page,Files);
	await page.locator(".project-row",{hasText:"b.layout"}).click();
	await Source(page).fill(Files["b.layout"]+"// b\n");
	await Open(page,"a.layout").click();
	await Source(page).fill(Files["a.layout"]+"// a\n");
	await page.evaluate(()=>{ window.writeDelay=400; });
	await page.keyboard.press("Control+s");
	await Open(page,"b.layout").click();
	await expect.poll(()=>page.evaluate(()=>window.writes)).toEqual(["a.layout"]);
	await expect(Tab(page,"a.layout").locator(".nih-unsaved-dot")).toHaveCount(0);
	await expect(Tab(page,"b.layout").locator(".nih-unsaved-dot")).toHaveCount(1);
	expect(await page.evaluate(()=>window.disk)).toEqual({"a.layout":Files["a.layout"]+"// a\n","b.layout":Files["b.layout"]});
});

test("closing an unsaved tab asks first, and Save and close writes that file",async ({page})=>{
	await MockProjectFolder(page,Files);
	await Source(page).fill(Files["a.layout"]+"// a\n");
	await page.locator(".project-row",{hasText:"b.layout"}).click();
	await page.getByRole("button",{name:"Close a.layout"}).click();
	const dialog=page.getByRole("dialog",{name:"Save changes?"});
	await dialog.getByRole("button",{name:"Cancel"}).click();
	await expect(page.locator(".nih-document-tab")).toHaveCount(2);
	await page.getByRole("button",{name:"Close a.layout"}).click();
	await dialog.getByRole("button",{name:"Save and close"}).click();
	await expect(page.locator(".nih-document-tab")).toHaveCount(1);
	expect((await page.evaluate(()=>window.disk))["a.layout"]).toBe(Files["a.layout"]+"// a\n");
	await expect(Source(page)).toHaveValue(Files["b.layout"]);
	await page.getByRole("button",{name:"Close b.layout"}).click();
	await expect(page.locator(".welcome-screen")).toBeVisible();
	await page.locator(".project-row",{hasText:"b.layout"}).click();
	await expect(Source(page)).toHaveValue(Files["b.layout"]);
});

test("opening another project asks before discarding unsaved layouts",async ({page})=>{
	await MockProjectFolder(page,Files);
	await Source(page).fill("unsaved work");
	const folder=join(await mkdtemp(join(tmpdir(),"nih-")),"Other");
	await mkdir(folder);
	await writeFile(join(folder,"c.layout"),Layout("Gamma"));
	const input=page.locator("input[webkitdirectory]").first();
	const dialog=page.getByRole("dialog",{name:"Discard unsaved layouts?"});
	await input.setInputFiles(folder);
	await expect(dialog).toContainText("a.layout");
	await dialog.getByRole("button",{name:"Cancel"}).click();
	await expect(Source(page)).toHaveValue("unsaved work");
	await input.setInputFiles(folder);
	await dialog.getByRole("button",{name:/Discard/}).click();
	await expect(Tab(page,"c.layout")).toHaveCount(1);
	await expect(page.locator(".nih-document-tab")).toHaveCount(1);
});

test("adding a widget after every tab is closed starts a new layout",async ({page})=>{
	await page.goto("/");
	await page.getByRole("button",{name:/Load Sample/}).click();
	await page.getByRole("button",{name:"Close Sample.layout"}).click();
	await expect(page.locator(".welcome-screen")).toBeVisible();
	await page.locator(".add-widget-menu summary").click();
	await page.locator(".widget-palette button").first().click();
	await expect(Tab(page,"Untitled.layout").locator(".nih-unsaved-dot")).toHaveCount(1);
	await expect(page.locator(".tree-row")).toHaveCount(1);
});
