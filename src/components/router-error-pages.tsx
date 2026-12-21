import { useTranslation } from "react-i18next"
import { useNavigate, type ErrorComponentProps } from "@tanstack/react-router"
import { Button } from "@/components/m3e/button"

function ErrorPageFrame({ code, title, description, detail, onAction, action }: {
  code: string
  title: string
  description: string
  detail?: string
  onAction: () => void
  action: string
}) {
  return <main className="flex min-h-full items-center justify-center p-6">
    <section className="flex w-full max-w-lg flex-col gap-5 rounded-3xl bg-surface-container-high p-8 text-on-surface shadow-elevation-2">
      <div className="font-heading text-display-small text-primary">{code}</div>
      <div className="flex flex-col gap-2">
        <h1 className="font-heading text-headline-small">{title}</h1>
        <p className="text-body-medium text-on-surface-variant">{description}</p>
      </div>
      {detail && <pre className="max-h-48 overflow-auto rounded-xl bg-surface-container-low p-4 text-body-small whitespace-pre-wrap break-words">{detail}</pre>}
      <div><Button onClick={onAction}>{action}</Button></div>
    </section>
  </main>
}

export function NotFoundPage() {
  const { t } = useTranslation("errors")
  const navigate = useNavigate()
  return <ErrorPageFrame code="404" title={t("pages.notFoundTitle")} description={t("pages.notFoundDescription")} action={t("pages.home")} onAction={() => void navigate({ to: "/" })} />
}

export function FatalErrorPage({ error, reset }: ErrorComponentProps) {
  const { t } = useTranslation("errors")
  const navigate = useNavigate()
  return <ErrorPageFrame code="500" title={t("pages.fatalTitle")} description={t("pages.fatalDescription")} detail={error instanceof Error ? error.stack || error.message : String(error)} action={t("pages.retry")} onAction={() => { reset(); void navigate({ to: "/", replace: true }) }} />
}
