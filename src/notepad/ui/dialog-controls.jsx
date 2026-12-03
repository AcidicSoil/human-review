import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogContent } from "@/components/ui/alert-dialog";

const openDialogs = new Map();
const confirmationIds = new Set(["workspace-project-delete-dialog", "workspace-delete-dialog", "workspace-batch-dialog", "admission-history-dialog"]);

function isConfirmation(dialog) {
  return confirmationIds.has(dialog.id) || Boolean(dialog.querySelector('button[type="submit"].delete'));
}

function DialogShell({ source, confirmation, attach, cancel, opener }) {
  const Root = confirmation ? AlertDialog : Dialog;
  const Content = confirmation ? AlertDialogContent : DialogContent;
  const focusTarget = () => source.ownerDocument.getElementById(source.dataset.hrFocus || "") || true;
  return <Root open onOpenChange={(open, details) => {
    if (!open && !cancel()) details.cancel();
  }} {...(confirmation ? {} : { disablePointerDismissal: true })}>
    <Content className="workspace-dialog hr-dialog-content"
      aria-labelledby={source.getAttribute("aria-labelledby")}
      aria-describedby={source.getAttribute("aria-describedby") || undefined}
      {...(confirmation ? {} : { showCloseButton: false })}
      initialFocus={focusTarget} finalFocus={() => opener?.isConnected ? opener : true}>
      <div ref={attach} />
    </Content>
  </Root>;
}

function close(dialog) {
  const entry = openDialogs.get(dialog);
  if (!entry) return undefined;
  openDialogs.delete(dialog);
  dialog.removeAttribute("open");
  dialog.append(...entry.children);
  delete dialog.dataset.hrDialogSource;
  delete dialog.dataset.hrFocus;
  entry.root.unmount();
  entry.host.remove();
  dialog.dispatchEvent(new Event("close"));
  if (entry.opener?.isConnected && !entry.opener.disabled) entry.opener.focus({ preventScroll: true });
  return true;
}

function open(dialog) {
  if (openDialogs.has(dialog)) return true;
  if (!dialog?.querySelector("form") || dialog.id === "artifact-detail") return undefined;
  const children = Array.from(dialog.childNodes);
  const opener = document.activeElement;
  const host = document.createElement("div");
  host.dataset.hrDialogHost = dialog.id;
  document.body.append(host);
  const root = createRoot(host);
  const confirmation = isConfirmation(dialog);
  const target = dialog.querySelector("[autofocus]") || (confirmation ? dialog.querySelector('button[type="button"]') : null);
  if (target?.id) dialog.dataset.hrFocus = target.id;
  const attach = element => { if (element) element.append(...children); };
  const cancel = () => {
    if (!dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) return false;
    close(dialog);
    return true;
  };
  openDialogs.set(dialog, { children, opener, host, root });
  dialog.dataset.hrDialogSource = "";
  dialog.setAttribute("open", "");
  flushSync(() => root.render(<DialogShell source={dialog} confirmation={confirmation}
    attach={attach} cancel={cancel} opener={opener} />));
  window.hrRecordControls?.sync();
  return true;
}

window.hrDialogs = { open, close };
