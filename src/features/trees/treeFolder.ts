import { treesApi } from "../../api/trees";
import { storedValue } from "../settings/preferences";

/** The folder for new and imported trees chosen in the settings; null: the default. */
export const treeFolderSetting = storedValue<string | null>("dzhins.trees.folder", null, (value) =>
  typeof value === "string" && value.trim() !== "" ? value : undefined,
);

/** Where new and imported trees go unless another folder is chosen (spec 9). */
export async function defaultTreeFolder(): Promise<string> {
  return treeFolderSetting.get() ?? (await treesApi.defaultFolder());
}
