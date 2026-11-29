import { CaptureUpdateAction } from "@excalidraw/element";

import { copyTextToSystemClipboard } from "../clipboard";
import { ExternalLinkIcon, copyIcon } from "../components/icons";
import { t } from "../i18n";

import { register } from "./register";

// The web address in a text that the context menu was opened on (see
// textLinks.ts): the way to open one while editing on a touch screen, where
// there's no Ctrl/Cmd+click.

export const actionOpenTextLink = register({
  name: "openTextLink",
  label: "labels.link.open",
  icon: ExternalLinkIcon,
  trackEvent: { category: "hyperlink", action: "open-text-link" },
  viewMode: true,
  perform: (elements, appState, _, app) => {
    const url = app.contextMenuTextLink;
    const element = url && app.scene.getSelectedElements(appState)[0];
    if (url && element) {
      app.openLink(url, element, null);
    }
    return { captureUpdate: CaptureUpdateAction.EVENTUALLY };
  },
  predicate: (elements, appState, _, app) => !!app.contextMenuTextLink,
});

export const actionCopyTextLink = register({
  name: "copyTextLink",
  label: "labels.link.copy",
  icon: copyIcon,
  trackEvent: { category: "hyperlink", action: "copy-text-link" },
  viewMode: true,
  perform: async (elements, appState, _, app) => {
    if (app.contextMenuTextLink) {
      try {
        await copyTextToSystemClipboard(app.contextMenuTextLink);
      } catch {
        throw new Error(t("errors.copyToSystemClipboardFailed"));
      }
    }
    return { captureUpdate: CaptureUpdateAction.EVENTUALLY };
  },
  predicate: (elements, appState, _, app) => !!app.contextMenuTextLink,
});
