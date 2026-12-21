import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";

export function YtSearchBar({
  query,
  loading,
  onQueryChange,
  onSubmit,
  onClear,
}: {
  query: string;
  loading: boolean;
  onQueryChange: (value: string) => void;
  onSubmit: () => void;
  onClear: () => void;
}) {
  const { t } = useTranslation(["youtube", "common"]);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      className="flex flex-wrap items-center gap-2"
    >
      <div className="flex min-w-[240px] flex-1 items-center gap-2.5 rounded-full border border-outline-variant/70 bg-surface-container px-4 py-2.5 transition-colors focus-within:border-primary">
        <Icon name="search" className="shrink-0 text-on-surface-variant" />
        <input
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={t("searchBar.placeholder")}
          aria-label={t("searchBar.aria")}
          className="w-full bg-transparent text-body-large text-on-surface outline-none placeholder:text-on-surface-variant [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            aria-label={t("common:actions.clearSearch")}
            onClick={onClear}
            className="state-layer grid size-7 shrink-0 place-items-center rounded-full text-on-surface-variant outline-none focus-ring"
          >
            <Icon name="close" size={18} />
          </button>
        )}
      </div>
      <Button type="submit" disabled={loading || !query.trim()}>
        {t("common:actions.search")}
      </Button>
    </form>
  );
}
