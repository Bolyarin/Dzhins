import "i18next";
import type bg from "./locales/bg.json";

// Makes t("...") keys type-checked against the Bulgarian (reference) locale.
declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    resources: { translation: typeof bg };
  }
}
