/** Reads a file of the app (for example an avatar) as a data URL; null if it cannot. */
export async function dataUrlOf(url: string): Promise<string | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/** Reads many files as data URLs, a few at a time; those that cannot be read are left out. */
export async function dataUrlsOf(urls: Iterable<string>): Promise<Map<string, string>> {
  const queue = [...new Set(urls)];
  const found = new Map<string, string>();
  const worker = async () => {
    for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
      const data = await dataUrlOf(url);
      if (data) found.set(url, data);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return found;
}
