import { useMemo, useState } from "react";

interface PendingImage {
  file: File;
  dataUrl: string;
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the picture."));
    reader.readAsDataURL(file);
  });
}

/** Pasted screenshots are all called `image.png`, so they get the time as their name. */
function baseName(file: File): string {
  const stem = file.name.replace(/\.[^.]*$/, "").replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^[-_]+|[-_]+$/g, "");
  if (stem && stem.toLowerCase() !== "image") return stem.slice(0, 60);
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `image-${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

/** Pictures added to a note being written. They are uploaded only when the note is saved, so cancelling leaves no files. */
export function usePendingImages() {
  const [images, setImages] = useState<ReadonlyMap<string, PendingImage>>(new Map());
  const previews = useMemo(() => new Map([...images].map(([path, { dataUrl }]) => [path, dataUrl])), [images]);

  /** Returns the paths to write into `content`, none of which it uses yet. */
  const add = async (files: File[], content: string): Promise<string[]> => {
    const added: [string, PendingImage][] = await Promise.all(
      files.map(async (file) => ["", { file, dataUrl: await readDataUrl(file) }] as [string, PendingImage]),
    );
    const taken = new Set(images.keys());
    for (const entry of added) {
      const stem = baseName(entry[1].file);
      const extension = { "image/jpeg": ".jpg", "image/svg+xml": ".svg" }[entry[1].file.type] ?? `.${entry[1].file.type.slice(6)}`;
      let path = `img/${stem}${extension}`;
      for (let n = 2; taken.has(path) || content.includes(path); n += 1) path = `img/${stem}-${n}${extension}`;
      taken.add(path);
      entry[0] = path;
    }
    setImages((prev) => new Map([...prev, ...added]));
    return added.map(([path]) => path);
  };

  /** Uploads the pictures `content` still shows, and returns it with the paths they were saved under. */
  const upload = async (noteId: number, content: string): Promise<string> => {
    let text = content;
    for (const [path, { file }] of images) {
      if (!content.includes(`(${path})`)) continue;
      const res = await fetch(`/api/library/notes/${noteId}/images?name=${encodeURIComponent(path.slice(4))}`, {
        method: "POST",
        headers: { "Content-Type": file.type },
        body: file,
      });
      const data = (await res.json().catch(() => ({}))) as { path?: string; detail?: unknown };
      if (!res.ok || !data.path) {
        throw new Error(`${path}: ${typeof data.detail === "string" ? data.detail : `Failed (${res.status})`}`);
      }
      text = text.split(`(${path})`).join(`(${data.path})`);
    }
    return text;
  };

  return { previews, add, upload, clear: () => setImages(new Map()) };
}
