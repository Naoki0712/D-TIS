import { expect, type Page } from "@playwright/test";

export async function openEditor(page: Page) {
  if (await page.getByRole("region", { name: "Signageレイアウトエディター", exact: true }).count()) return;
  await page.getByRole("button", { name: /エディターで細かく編集する/ }).click();
}

export async function openQuickSettings(page: Page) {
  await openEditor(page);
  const button = page.getByRole("button", { name: "クイック設定", exact: true });
  if (await button.getAttribute("aria-expanded") !== "true") await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
}

export async function showControllerHome(page: Page) {
  const editorBack = page.getByRole("button", { name: "編集を終える", exact: true });
  if (await editorBack.count()) await editorBack.click();
  else {
    const liveBack = page.getByRole("button", { name: "トップに戻る", exact: true });
    if (await liveBack.count()) await liveBack.click();
  }
}
