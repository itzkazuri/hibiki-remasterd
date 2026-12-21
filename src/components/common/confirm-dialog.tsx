import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogIcon,
  DialogTitle,
} from "@/components/m3e/dialog";
import { Icon } from "@/components/m3e/icon";

type ConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  icon?: string;
  /** Resolves to an error message, or `null` when the action succeeded. */
  onConfirm: () => Promise<string | null>;
};

/** Material 3 confirmation dialog for destructive actions. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  icon = "delete",
  onConfirm,
}: ConfirmDialogProps) {
  const { t } = useTranslation("common");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setError(null);
      setBusy(false);
    }
  }, [open]);

  async function handleConfirm() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const message = await onConfirm();
    setBusy(false);
    if (message) {
      setError(message);
    } else {
      onOpenChange(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogIcon>
            <Icon name={icon} />
          </DialogIcon>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {error && (
          <div
            role="alert"
            className="rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container"
          >
            {error}
          </div>
        )}

        <DialogFooter>
          <Button variant="text" disabled={busy} onClick={() => onOpenChange(false)}>
            {t("actions.cancel")}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void handleConfirm()}>
            {busy ? t("actions.processing") : (confirmLabel ?? t("actions.delete"))}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
