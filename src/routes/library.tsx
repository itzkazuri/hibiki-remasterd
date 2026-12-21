import { useTranslation } from "react-i18next";
import { Icon } from "@/components/m3e/icon";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/m3e/empty";

export function LibraryPage() {
  const { t } = useTranslation("library");
  return (
    <div className="flex w-full flex-col gap-6 px-6 py-6 lg:px-10 lg:py-8">
      <header>
        <p className="text-label-large text-primary">{t("eyebrow")}</p>
        <h1 className="mt-0.5 text-headline-large-emphasized sm:text-display-small">
          {t("title")}
        </h1>
      </header>

      <Empty className="rounded-4xl bg-surface-container-low py-16">
        <EmptyHeader>
          <EmptyMedia variant="icon" className="size-14 rounded-2xl">
            <Icon name="video_library" size={28} />
          </EmptyMedia>
          <EmptyTitle>{t("emptyTitle")}</EmptyTitle>
          <EmptyDescription>{t("emptyDescription")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  );
}
