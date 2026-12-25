import * as React from "react"
import { useTranslation } from "react-i18next"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/m3e/dialog"
import { Button } from "@/components/m3e/button"
import {
  copyDiagnosticReport,
  formatError,
  logger,
  openLogFolder,
  reportOnGitHub,
} from "@/lib/logger"

type ErrorReport = { title: string; detail: string }

class ErrorBoundary extends React.Component<
  {
    onError: (error: unknown, componentStack: string) => void
    children: React.ReactNode
  },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    this.props.onError(error, info.componentStack ?? "")
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

export function GlobalErrorBoundary({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation("errors")
  const [report, setReport] = React.useState<ErrorReport | null>(null)
  const [resetKey, setResetKey] = React.useState(0)
  const [notice, setNotice] = React.useState<string | null>(null)

  const reportError = React.useCallback(
    (value: unknown, componentStack = "") => {
      const base = formatError(value)
      const detail = componentStack
        ? `${base}\nComponent stack:${componentStack}`
        : base
      logger.error("web:react", `Uncaught React render error: ${detail}`)
      setNotice(null)
      setReport({ title: t("global.title"), detail })
    },
    [t],
  )

  const recover = React.useCallback(() => {
    setNotice(null)
    setReport(null)
    setResetKey((key) => key + 1)
  }, [])

  const copyDetail = async () => {
    if (!report) return
    const copied = await copyDiagnosticReport(report.title, report.detail)
    if (copied) setNotice(t("global.copied"))
  }

  const openFolder = async () => {
    const opened = await openLogFolder()
    if (!opened) setNotice(t("global.logFolderFailed"))
  }

  return (
    <>
      <ErrorBoundary key={resetKey} onError={reportError}>
        {children}
      </ErrorBoundary>
      <Dialog
        open={report !== null}
        onOpenChange={(open) => {
          if (!open) recover()
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{report?.title}</DialogTitle>
            <DialogDescription>
              {t("global.description")} {t("global.reportHint")}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3">
            <pre className="max-h-64 overflow-auto rounded-lg bg-surface-container-low p-3 text-body-small whitespace-pre-wrap break-words text-on-surface">
              {report?.detail}
            </pre>
            {notice && (
              <p className="text-body-small text-on-surface-variant">{notice}</p>
            )}
          </DialogBody>
          <DialogFooter className="flex flex-wrap justify-end gap-2">
            <Button variant="text" onClick={() => void copyDetail()}>
              {t("global.copy")}
            </Button>
            <Button variant="text" onClick={() => void openFolder()}>
              {t("global.openLogFolder")}
            </Button>
            <Button
              variant="tonal"
              onClick={() => {
                if (report) void reportOnGitHub(report.title, report.detail)
              }}
            >
              {t("global.reportOnGithub")}
            </Button>
            <Button variant="tonal" onClick={recover}>
              {t("global.retry")}
            </Button>
            <Button onClick={() => window.location.reload()}>
              {t("global.reload")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
