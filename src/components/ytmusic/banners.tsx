import { Trans, useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { cn } from "@/lib/m3e/cn";
import type { YtNotice } from "@/lib/use-ytmusic";

export function YtRateLimitBanner() {
  const { t } = useTranslation("youtube");
  return (
    <div className="flex items-start gap-2.5 rounded-2xl border border-outline-variant/40 bg-surface-container-low px-4 py-3 text-body-small text-on-surface-variant">
      <Icon name="info" size={20} className="mt-0.5 shrink-0 text-primary" />
      <p>
        <Trans
          t={t}
          i18nKey="rateLimit"
          components={{
            strong: <strong />,
            mono: <span className="font-mono" />,
          }}
        />
      </p>
    </div>
  );
}

export function YtNoticeBanner({
  notice,
  onDismiss,
  onOpenMusic,
  onOpenFfmpegSettings,
}: {
  notice: YtNotice;
  onDismiss: () => void;
  onOpenMusic: () => void;
  onOpenFfmpegSettings: () => void;
}) {
  const { t } = useTranslation(["youtube", "common"]);
  return (
    <div
      role={notice.kind === "error" ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 text-body-medium",
        notice.kind === "error"
          ? "bg-error-container text-on-error-container"
          : notice.kind === "info"
            ? "bg-surface-container-high text-on-surface"
            : "bg-secondary-container text-on-secondary-container",
      )}
    >
      <Icon
        name={
          notice.kind === "error"
            ? "error"
            : notice.kind === "info"
              ? "info"
              : "check_circle"
        }
        className="shrink-0"
      />
      <p className="min-w-0 flex-1 break-words">{notice.text}</p>
      {notice.kind === "success" && (
        <Button size="sm" variant="tonal" onClick={onOpenMusic}>
          {t("notice.openMusic")}
        </Button>
      )}
      {notice.action === "ffmpeg-settings" && (
        <Button size="sm" variant="tonal" onClick={onOpenFfmpegSettings}>
          {t("notice.openFfmpegSettings")}
        </Button>
      )}
      <button
        type="button"
        aria-label={t("common:actions.closeNotification")}
        onClick={onDismiss}
        className="state-layer grid size-8 shrink-0 place-items-center rounded-full outline-none focus-ring"
      >
        <Icon name="close" size={18} />
      </button>
    </div>
  );
}
