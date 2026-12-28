import { matchPath } from "react-router";

/** Pages that are not in the side menu, with where Back goes when there is no earlier page. */
const BACK_PARENTS: readonly { pattern: string; parent: (treeOpen: boolean) => string }[] = [
  { pattern: "/people/:id", parent: () => "/people" },
  { pattern: "/settings", parent: (treeOpen) => (treeOpen ? "/family" : "/") },
];

/** The parent for Back on this path, or undefined when the page is in the menu. */
export function backParent(pathname: string, treeOpen: boolean): string | undefined {
  return BACK_PARENTS.find(({ pattern }) => matchPath(pattern, pathname))?.parent(treeOpen);
}
