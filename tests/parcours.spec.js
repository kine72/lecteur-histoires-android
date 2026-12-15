// Parcours d'un pack exporté par l'éditeur (Atelier d'histoires) : import, menu, sous-menu, histoire.
import { test, expect } from "@playwright/test";
import { fileURLToPath } from "node:url";

const fixture = name => fileURLToPath(new URL("./fixtures/" + name, import.meta.url));
const title = page => page.locator("#view h2");

// En cas d'échec, montrer ce que l'appli affiche (message d'erreur de démarrage compris).
test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    console.log("[" + testInfo.project.name + "] écran :", (await page.locator("#app").innerText().catch(() => "?")).slice(0, 1500));
  }
});

test("importe un pack de l'éditeur et navigue jusqu'à une histoire de sous-menu", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("./");
  await page.setInputFiles("#file", fixture("pack-editeur.zip"));
  await expect(page.locator("#status")).toContainText("Pack test");
  await expect(title(page)).toHaveText("Pack test");

  // Selon la version, OK ouvre le menu directement ou passe d'abord par la couverture.
  await page.click("#ok");
  await expect(title(page)).not.toHaveText("Pack test");
  if (await title(page).textContent() === "Couverture") await page.click("#ok");
  await expect(title(page)).toHaveText("Histoire A");

  await page.click("#right");
  await expect(title(page)).toHaveText("Sous-menu B");
  await page.click("#left");
  await expect(title(page)).toHaveText("Histoire A");
  await page.click("#right");
  await page.click("#ok");
  await expect(title(page)).toHaveText("Histoire C");
  await page.click("#ok");
  await expect(page.locator("#player")).toHaveClass(/story-mode/);

  // À la fin de l'histoire, retour sur son titre dans le sous-menu.
  await expect(page.locator("#player")).not.toHaveClass(/story-mode/, { timeout: 10000 });
  await expect(title(page)).toHaveText("Histoire C");
  expect(errors).toEqual([]);
});

test("lit un pack STUdio générique (écrans sans type, couverture squareOne)", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("./");
  await page.setInputFiles("#file", fixture("pack-studio.zip"));
  await expect(page.locator("#status")).toContainText("Pack STUdio");
  await page.click("#ok");
  await expect(title(page)).toHaveText("Histoire A");
  await page.click("#right");
  await page.click("#ok");
  await expect(title(page)).toHaveText("Histoire C");
  await page.click("#ok");
  await expect(page.locator("#player")).toHaveClass(/story-mode/);
  await expect(page.locator("#ok")).toBeDisabled();
  await expect(page.locator("#player")).not.toHaveClass(/story-mode/, { timeout: 10000 });
  await expect(title(page)).toHaveText("Histoire C");
  expect(errors).toEqual([]);
});

test("refuse une archive qui n'est pas un pack", async ({ page }) => {
  await page.goto("./");
  await page.setInputFiles("#file", fixture("pas-un-pack.zip"));
  await expect(page.locator("#status")).toContainText("Import impossible");
});

test("le bouton Pause annonce son vrai rôle", async ({ page }) => {
  await page.goto("./");
  await page.setInputFiles("#file", fixture("pack-editeur.zip"));
  await expect(title(page)).toHaveText("Pack test");
  const label = await page.locator("#play").getAttribute("aria-label");
  const text = await page.locator("#play small").textContent();
  expect(label).toBe(text);
});
