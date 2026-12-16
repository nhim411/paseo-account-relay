import { Platform } from "react-native";
import { MAX_CONNECTION_JSON_LENGTH } from "../shared/connection-profiles";

interface FileControl {
  type: string;
  accept: string;
  files: ArrayLike<{ name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> }> | null;
  style: { display: string };
  addEventListener(name: "change" | "cancel", listener: () => void, options: { once: true }): void;
  click(): void;
  remove(): void;
}

interface DownloadLink {
  href: string;
  download: string;
  click(): void;
  remove(): void;
}

// Paseo's desktop and browser clients use React Native Web. Keep browser APIs here.
const browser = globalThis as typeof globalThis & {
  document?: {
    createElement(tag: "input"): FileControl;
    createElement(tag: "a"): DownloadLink;
    body: { appendChild(element: FileControl | DownloadLink): void };
  };
  TextDecoder: new (encoding: string, options: { fatal: boolean }) => { decode(bytes: Uint8Array): string };
  Blob: new (parts: string[], options: { type: string }) => Blob;
};

export function connectionFilesAvailable(): boolean {
  return Platform.OS === "web" && Boolean(browser.document);
}

export async function chooseConnectionFile(): Promise<{ name: string; json: string } | null> {
  const page = Platform.OS === "web" ? browser.document : undefined;
  if (!page) return null;

  const picker = page.createElement("input");
  picker.type = "file";
  picker.accept = ".json,application/json";
  picker.style.display = "none";
  page.body.appendChild(picker);
  try {
    const file = await new Promise<NonNullable<FileControl["files"]>[number] | undefined>((resolve, reject) => {
      picker.addEventListener("change", () => resolve(picker.files?.[0]), { once: true });
      picker.addEventListener("cancel", () => resolve(undefined), { once: true });
      try {
        picker.click();
      } catch (error) {
        reject(error);
      }
    });
    if (!file) return null;
    if (file.size > MAX_CONNECTION_JSON_LENGTH * 4 + 3) throw new Error("This connection export is too large.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" :
      bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
    try {
      return { name: file.name, json: new browser.TextDecoder(encoding, { fatal: true }).decode(bytes) };
    } catch {
      throw new Error("Save the file as UTF-8 or UTF-16 JSON and try again.");
    }
  } finally {
    picker.remove();
  }
}

export function downloadConnectionFile(json: string): void {
  const page = Platform.OS === "web" ? browser.document : undefined;
  if (!page) return;
  const link = page.createElement("a");
  const url = URL.createObjectURL(new browser.Blob([json], { type: "application/json;charset=utf-8" }));
  try {
    link.href = url;
    link.download = "account-relay-profiles.json";
    page.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
}
