/** A note (HTML) as short plain text. */
export function noteText(html: string): string {
  const text = new DOMParser().parseFromString(html, "text/html").body.textContent ?? "";
  const plain = text.replace(/\s+/g, " ").trim();
  return plain.length > 160 ? `${plain.slice(0, 159)}…` : plain;
}
