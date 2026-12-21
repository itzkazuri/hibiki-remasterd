import { useEffect, useState, type FormEvent } from "react";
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

type PlaylistNameDialogProps = {
  open: boolean;
  mode: "create" | "rename";
  initialName?: string;
  onOpenChange: (open: boolean) => void;
  /** Resolves to an error message, or `null` when the playlist was saved. */
  onSubmit: (name: string) => Promise<string | null>;
};

export function PlaylistNameDialog({
  open,
  mode,
  initialName = "",
  onOpenChange,
  onSubmit,
}: PlaylistNameDialogProps) {
  const { t } = useTranslation(["music", "common"]);
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName(initialName);
      setError(null);
      setBusy(false);
    }
  }, [open, initialName, mode]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    const message = await onSubmit(trimmed);
    setBusy(false);
    if (message) {
      setError(message);
    } else {
      onOpenChange(false);
    }
  }

  const isCreate = mode === "create";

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
            <Icon name={isCreate ? "playlist_add" : "edit"} />
          </DialogIcon>
          <DialogTitle>
            {isCreate ? t("nameDialog.titleCreate") : t("nameDialog.titleRename")}
          </DialogTitle>
          <DialogDescription>
            {isCreate
              ? t("nameDialog.descriptionCreate")
              : t("nameDialog.descriptionRename")}
          </DialogDescription>
        </DialogHeader>

        <form className="flex flex-col gap-3" onSubmit={(event) => void handleSubmit(event)}>
          <label className="flex flex-col gap-1.5">
            <span className="text-label-large text-on-surface-variant">
              {t("nameDialog.nameLabel")}
            </span>
            <input
              autoFocus
              value={name}
              maxLength={80}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("nameDialog.placeholder")}
              aria-label={t("nameDialog.nameLabel")}
              className="h-14 w-full rounded-xl bg-surface-container-highest px-4 text-body-large text-on-surface outline-none placeholder:text-on-surface-variant focus:ring-2 focus:ring-primary"
            />
          </label>

          {error && (
            <div
              role="alert"
              className="rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container"
            >
              {error}
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="text"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" disabled={busy || name.trim().length === 0}>
              {busy
                ? t("common:actions.saving")
                : isCreate
                  ? t("nameDialog.create")
                  : t("nameDialog.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
