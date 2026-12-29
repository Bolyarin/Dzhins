import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "../../api/errors";
import {
  gedcomApi,
  type ImportOptions,
  type ImportPreview,
  type TextEncoding,
} from "../../api/gedcom";

export interface ImportPreviewState {
  /** null while the file is read. */
  preview: ImportPreview | null;
  loadError: string | null;
  splitPatronymic: boolean;
  setSplitPatronymic: (split: boolean) => void;
  /** Reads the file again with this character set. */
  setEncoding: (encoding: TextEncoding) => void;
  /** What the user chose, for the import. */
  options: (preview: ImportPreview) => ImportOptions;
}

/** Reads a GEDCOM file for the preview and keeps the options chosen in it (spec 8.1.1). */
export function useImportPreview(path: string): ImportPreviewState {
  const { t, i18n } = useTranslation();
  const [encoding, setEncoding] = useState<TextEncoding | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [splitPatronymic, setSplitPatronymic] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    gedcomApi
      .preview(path, encoding)
      .then((result) => {
        if (cancelled) return;
        setPreview(result);
        setLoadError(null);
        // The suggestion counts until the user decides.
        setSplitPatronymic((current) => current ?? result.patronymicSuggested);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setLoadError(errorMessage(t, failure));
      });
    return () => {
      cancelled = true;
    };
  }, [path, encoding, t]);

  return {
    preview,
    loadError,
    splitPatronymic: splitPatronymic ?? false,
    setSplitPatronymic,
    setEncoding,
    options: (shown) => ({
      encoding: shown.encoding,
      splitPatronymic: splitPatronymic ?? false,
      language: i18n.language.startsWith("en") ? "en" : "bg",
    }),
  };
}
