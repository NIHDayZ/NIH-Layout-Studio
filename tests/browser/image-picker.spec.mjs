import { test, expect } from "@playwright/test";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const COLORS = ["#ff0000", "#00ff00", "#0000ff", "#ffff00"];
const LAYOUT = `FrameWidgetClass Root {\n position 0 0\n size 1 1\n {\n  ImageWidgetClass Icon {\n   position 0 0\n   size 64 64\n   image0 "set:nih_icons image:icon1"\n   mode blend\n  }\n  ImageWidgetClass Empty {\n   position 0 0\n   size 64 64\n  }\n }\n}\n`;

function ImageSet(name, prefix, count) {
	const images = Array.from({ length: count }, (_, index) => `  ImageSetDefClass ${prefix}${index} {\n   Name "${prefix}${index}"\n   Pos ${(index % 4) * 64} 0\n   Size 64 ${index % 4 === 3 ? 16 : 64}\n   Flags 0\n  }`).join("\n");
	return `ImageSetClass {\n Name "${name}"\n RefSize 256 64\n Textures {\n  ImageSetTextureClass {\n   mpix 0\n   path "GUI/${name}.edds"\n  }\n }\n Images {\n${images}\n }\n}\n`;
}

test.beforeEach(async ({ page }) => {
	const folder = join(await mkdtemp(join(tmpdir(), "nih-")), "NIH_Icons");
	await mkdir(join(folder, "GUI"), { recursive: true });
	const atlas = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="64">${COLORS.map((color, index) => `<rect x="${index * 64}" width="64" height="64" fill="${color}"/>`).join("")}</svg>`;
	await writeFile(join(folder, "GUI/icons.layout"), LAYOUT);
	for (const [name, prefix, count] of [["nih_icons", "icon", 4], ["nih_many", "item", 600]]) {
		await writeFile(join(folder, `GUI/${name}.imageset`), ImageSet(name, prefix, count));
		await writeFile(join(folder, `GUI/${name}.svg`), atlas);
	}
	await page.goto("/");
	await page.locator("input[webkitdirectory]").first().setInputFiles(folder);
	await page.locator(".tree-row-main", { hasText: "Icon" }).click();
});

const Picker = (page) => page.getByRole("dialog", { name: "Choose Image" });
const Source = async (page) => {
	await page.getByRole("tab", { name: "Code" }).click();
	return await page.getByLabel("Layout source").inputValue();
};

test("picking an image changes only that value and is one undo step", async ({ page }) => {
	await page.getByRole("button", { name: "Browse images…" }).first().click();
	const picker = Picker(page);
	await expect(picker.getByRole("option", { selected: true })).toContainText("icon1");
	await expect(picker.locator(".image-tile")).toHaveCount(4);
	await picker.getByRole("option", { name: "icon2" }).click();
	await expect(picker).toContainText("set:nih_icons image:icon2");
	await picker.getByRole("button", { name: "Use image" }).click();
	await expect(picker).toHaveCount(0);
	expect(await Source(page)).toBe(LAYOUT.replace("image:icon1", "image:icon2"));
	await page.getByRole("button", { name: "Undo" }).click();
	expect(await Source(page)).toBe(LAYOUT);
});

test("thumbnails show the right part of the atlas at its own proportions", async ({ page }) => {
	await page.getByRole("button", { name: "Browse images…" }).first().click();
	const pixels = async (name) => {
		const shot = await Picker(page).getByRole("option", { name }).locator(".image-resource-preview").screenshot();
		return await page.evaluate(async (data) => {
			const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
			const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d");
			canvas.drawImage(image, 0, 0);
			return [32, 6].map((y) => [...canvas.getImageData(32, y, 1, 1).data.slice(0, 3)].join());
		}, shot.toString("base64"));
	};
	expect(await pixels("icon0")).toEqual(["255,0,0", "255,0,0"]);
	expect(await pixels("icon2")).toEqual(["0,0,255", "0,0,255"]);
	// icon3 is 64 x 16, so the space above it stays empty.
	expect(await pixels("icon3")).toEqual(["255,255,0", "70,82,90"]);
});

test("search spans imagesets, large sets load as you scroll, and the keyboard works", async ({ page }) => {
	await page.getByRole("button", { name: "Browse images…" }).first().click();
	const picker = Picker(page);
	await picker.getByLabel("Search images").fill("item5");
	await expect(picker).toContainText("No images match.");
	await picker.getByRole("button", { name: "Search all imagesets" }).click();
	await expect(picker.getByRole("status")).toHaveText("111 images");
	await picker.getByLabel("Search images").fill("");
	await picker.getByRole("button", { name: /nih_many/ }).click();
	await expect(picker.locator(".image-tile")).toHaveCount(240);
	// Rows must keep their full height however many there are.
	const cut = await picker.locator(".image-tile").evaluateAll((tiles) => tiles.filter((tile) => tile.scrollHeight > tile.clientHeight + 1).length);
	expect(cut).toBe(0);
	await picker.locator(".image-picker-grid").evaluate((grid) => grid.scrollTo(0, grid.scrollHeight));
	await expect(picker.locator(".image-tile")).toHaveCount(480);
	await picker.getByLabel("Search images").fill("item59");
	await picker.getByLabel("Search images").press("ArrowDown");
	await page.keyboard.press("ArrowRight");
	await expect(picker.getByRole("option", { selected: true })).toContainText("item590");
	await picker.getByRole("option", { name: "item590" }).dblclick();
	expect(await Source(page)).toContain('image0 "set:nih_many image:item590"');
});

test("Esc leaves the layout alone, and a widget without an image can get one", async ({ page }) => {
	await page.getByRole("button", { name: "Choose image for image0" }).click();
	await Picker(page).getByRole("option", { name: "icon3" }).click();
	await page.keyboard.press("Escape");
	await expect(Picker(page)).toHaveCount(0);
	await expect(page.locator(".nih-unsaved-dot")).toHaveCount(0);
	await page.locator(".tree-row-main", { hasText: "Empty" }).click();
	await page.locator(".schema-add-row select").first().selectOption("image0");
	await page.locator(".schema-add-row").getByRole("button", { name: "Browse images…" }).click();
	await Picker(page).getByRole("option", { name: "icon0" }).dblclick();
	await page.locator(".schema-add-row").getByRole("button", { name: "Add", exact: true }).click();
	expect((await Source(page)).match(/image0 .*/g)).toEqual(['image0 "set:nih_icons image:icon1"', 'image0 "set:nih_icons image:icon0"']);
});
