/** Names for assistive technology that no visible text provides. */
import type { Source, Translation } from "../types";

export const en = {
  "a11y.sidebar": "Branches, tags and repository tools",
  "a11y.commits": "Commits",
  "a11y.diff": "Diff",
  "a11y.staging": "Changes and commit",
  "a11y.notifications": "Notifications",
  "a11y.resizeSidebar": "Width of the sidebar",
  "a11y.resizeDiff": "Height of the diff",
  "a11y.resizeStaging": "Width of the changes panel",
  "a11y.pixels": { one: "{count} pixel", other: "{count} pixels" },
  "a11y.percent": "{count}%",
} as const satisfies Source;

export const pl: Translation<typeof en> = {
  "a11y.sidebar": "Gałęzie, tagi i narzędzia repozytorium",
  "a11y.commits": "Commity",
  "a11y.diff": "Diff",
  "a11y.staging": "Zmiany i commit",
  "a11y.notifications": "Powiadomienia",
  "a11y.resizeSidebar": "Szerokość panelu bocznego",
  "a11y.resizeDiff": "Wysokość diffa",
  "a11y.resizeStaging": "Szerokość panelu zmian",
  "a11y.pixels": { one: "{count} piksel", few: "{count} piksele", many: "{count} pikseli", other: "{count} piksela" },
  "a11y.percent": "{count}%",
};
