import * as React from "react"
import { useTranslation } from "react-i18next"
import { useNavigate, type ErrorComponentProps } from "@tanstack/react-router"
import { Button } from "@/components/m3e/button"
import {
  copyDiagnosticReport,
  formatError,
  logError,
  openLogFolder,
  reportOnGitHub,
} from "@/lib/logger"

function ErrorPageFrame({
  code,
  title,
  description,
  detail,
  actions,
}: {
  code: string
  title: string
  description: string
  detail?: string
  actions: React.ReactNode
}) {
  return (
    <main className="flex min-h-full items-center justify-center p-6">
      <section className="flex w-full max-w-lg flex-col gap-5 rounded-3xl bg-surface-container-high p-8 text-on-surface shadow-elevation-2">
        <div className="font-heading text-display-small text-primary">{code}</div>
        <div className="flex flex-col gap-2">
          <h1 className="font-heading text-headline-small">{title}</h1>
          <p className="text-body-medium text-on-surface-variant">{description}</p>
        </div>
        {detail && (
          <pre className="max-h-48 overflow-auto rounded-xl bg-surface-container-low p-4 text-body-small whitespace-pre-wrap break-words">
            {detail}
          </pre>
        )}
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </section>
    </main>
  )
}

export function NotFoundPage() {
  const { t } = useTranslation("errors")
  const navigate = useNavigate()
  return (
    <ErrorPageFrame
      code="404"
      title={t("pages.notFoundTitle")}
      description={t("pages.notFoundDescription")}
      actions={
        <Button onClick={() => void navigate({ to: "/" })}>
          {t("pages.home")}
        </Button>
      }
    />
  )
}

export function FatalErrorPage({ error, reset }: ErrorComponentProps) {
  const { t } = useTranslation("errors")
  const navigate = useNavigate()
  const detail =
    error instanceof Error ? error.stack || error.message : formatError(error)
  const loggedRef = React.useRef(false)
  const [notice, setNotice] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (loggedRef.current) return
    loggedRef.current = true
    logError("web:router", error, "Fatal route render error")
  }, [error])

  const copyDetail = async () => {
    const copied = await copyDiagnosticReport(t("pages.fatalTitle"), detail)
    if (copied) setNotice(t("global.copied"))
  }

  const openFolder = async () => {
    const opened = await openLogFolder()
    if (!opened) setNotice(t("global.logFolderFailed"))
  }

  return (
    <ErrorPageFrame
      code="500"
      title={t("pages.fatalTitle")}
      description={t("pages.fatalDescription")}
      detail={detail}
      actions={
        <>
          <Button
            onClick={() => {
              reset()
              void navigate({ to: "/", replace: true })
            }}
          >
            {t("pages.retry")}
          </Button>
          <Button
            variant="tonal"
            onClick={() => void reportOnGitHub(t("pages.fatalTitle"), detail)}
          >
            {t("global.reportOnGithub")}
          </Button>
          <Button variant="text" onClick={() => void copyDetail()}>
            {t("global.copy")}
          </Button>
          <Button variant="text" onClick={() => void openFolder()}>
            {t("global.openLogFolder")}
          </Button>
          <Button
            variant="text"
            onClick={() => window.location.reload()}
          >
            {t("global.reload")}
          </Button>
          {notice && (
            <span className="w-full text-body-small text-on-surface-variant">
              {notice}
            </span>
          )}
        </>
      }
    />
  )
}
