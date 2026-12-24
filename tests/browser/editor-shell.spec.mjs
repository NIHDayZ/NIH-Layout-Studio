import { test, expect } from "@playwright/test";

test.beforeEach(async ({page})=>{
	await page.goto("/");
	await page.getByRole("button",{name:/Load Sample/}).click();
	await expect(page.locator(".tree-row")).toHaveCount(6);
});

test("one theme defines the editor colors",async ({page})=>{
	const colors=await page.evaluate(()=>["--nih-bg","--nih-panel","--nih-accent"].map((name)=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()));
	expect(colors).toEqual(["#101417","#191f23","#4c9c98"]);
});

test("folded branches hide widgets, and selecting a search result unfolds them",async ({page})=>{
	const rows=page.locator(".tree-row");
	await page.getByRole("button",{name:"Collapse SampleRoot"}).click();
	await expect(rows).toHaveCount(1);
	const search=page.getByLabel("Search widgets");
	await search.fill("ExampleContentLabel");
	await search.press("Enter");
	await search.press("Escape");
	await expect(rows).toHaveCount(6);
});

test("Delete pressed in a tool dialog does not delete the selected widget",async ({page})=>{
	await page.locator(".tree-row-main",{hasText:"ExampleTitle"}).click();
	await page.locator(".toolbar-menu summary",{hasText:"Tools"}).click();
	await page.getByRole("button",{name:/EDDS/}).click();
	await page.keyboard.press("Delete");
	await page.keyboard.press("Escape");
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await expect(page.locator(".tree-row")).toHaveCount(6);
});
