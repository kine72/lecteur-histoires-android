// Comportements propres à l'iPhone, testables sans iPhone :
// identité iPhone (bandeau d'installation) et volume en lecture seule comme sur Safari iOS.
import { test, expect } from "@playwright/test";
import { fileURLToPath } from "node:url";

const fixture = name => fileURLToPath(new URL("./fixtures/" + name, import.meta.url));
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

test.describe("sur iPhone (Safari, appli non installée)", () => {
  test.use({ userAgent: IPHONE_UA });

  test("explique comment installer le lecteur", async ({ page }) => {
    await page.goto("./");
    await expect(page.locator(".ios-install")).toContainText("Sur l’écran d’accueil");
  });
});

test("plafonne le volume par Web Audio quand audio.volume est bloqué (comme sur iPhone)", async ({ page }) => {
  await page.addInitScript(() => {
    // Safari iOS : le volume d'un élément audio ne se règle pas par le code.
    Object.defineProperty(HTMLMediaElement.prototype, "volume", { get: () => 1, set: () => {}, configurable: true });
    const Native = window.AudioContext || window.webkitAudioContext;
    window.__gains = [];
    window.AudioContext = class extends Native {
      createGain() { const node = super.createGain(); window.__gains.push(node); return node; }
    };
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("./");
  await page.setInputFiles("#file", fixture("pack-editeur.zip"));
  await expect(page.locator("#view h2")).toHaveText("Pack test");
  await page.click("#ok");
  await expect(page.locator("#view h2")).not.toHaveText("Pack test");
  if (await page.locator("#view h2").textContent() === "Couverture") await page.click("#ok");
  await expect(page.locator("#view h2")).toHaveText("Histoire A");
  const gain = await page.evaluate(() => window.__gains.map(node => node.gain.value));
  expect(gain).toEqual([0.5]);
  await page.click("#ok");
  await expect(page.locator("#player")).toHaveClass(/story-mode/);
  await expect(page.locator("#player")).not.toHaveClass(/story-mode/, { timeout: 10000 });
  expect(errors).toEqual([]);
});
