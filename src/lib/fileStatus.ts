import type { MessageKey } from "./i18n";

/** Full names of the file statuses shown as a letter or an icon. */
export const FILE_STATUS_LABELS: Record<string, MessageKey> = {
  added: "staging.statusAdded",
  modified: "staging.statusModified",
  deleted: "staging.statusDeleted",
  renamed: "staging.statusRenamed",
  copied: "staging.statusCopied",
  typechange: "staging.statusTypechange",
  untracked: "staging.statusUntracked",
  conflicted: "staging.statusConflicted",
};
