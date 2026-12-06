import type { TDocumentDefinitions } from "pdfmake/interfaces";

/**
 * Makes the PDF of a report, as base64. pdfmake and its fonts (Roboto, with Cyrillic)
 * are loaded the first time a report is made, not with the app.
 */
export async function pdfBase64(doc: TDocumentDefinitions): Promise<string> {
  const [{ default: pdfMake }, { default: vfs }] = await Promise.all([
    import("pdfmake/build/pdfmake"),
    import("pdfmake/build/vfs_fonts"),
  ]);
  pdfMake.addVirtualFileSystem(vfs);
  return pdfMake.createPdf(doc).getBase64();
}
