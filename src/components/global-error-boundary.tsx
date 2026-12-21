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

type ErrorReport = { title: string; detail: string }

function errorDetail(value: unknown): string {
  if (value instanceof Error) return value.stack || value.message
  if (typeof value === "string") return value
  try { return JSON.stringify(value, null, 2) || String(value) } catch { return String(value) }
}

class ErrorBoundary extends React.Component<
  { onError: (error: unknown) => void; children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error) { this.props.onError(error) }
  render() { return this.state.failed ? null : this.props.children }
}

export function GlobalErrorBoundary({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation("errors")
  const [report, setReport] = React.useState<ErrorReport | null>(null)
  const reportError = React.useCallback((value: unknown, title = t("global.title")) => {
    setReport({ title, detail: errorDetail(value) })
  }, [t])

  React.useEffect(() => {
    const onError = (event: ErrorEvent) => reportError(event.error ?? event.message)
    const onRejection = (event: PromiseRejectionEvent) => reportError(event.reason)
    window.addEventListener("error", onError)
    window.addEventListener("unhandledrejection", onRejection)
    return () => {
      window.removeEventListener("error", onError)
      window.removeEventListener("unhandledrejection", onRejection)
    }
  }, [reportError])

  const copyDetail = async () => {
    if (!report) return
    try { await navigator.clipboard.writeText(report.detail) } catch { /* Clipboard may be unavailable. */ }
  }

  return <>
    <ErrorBoundary onError={reportError}>{children}</ErrorBoundary>
    <Dialog open={report !== null} onOpenChange={(open) => { if (!open) setReport(null) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{report?.title}</DialogTitle>
          <DialogDescription>{t("global.description")}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <pre className="max-h-64 overflow-auto rounded-lg bg-surface-container-low p-3 text-body-small whitespace-pre-wrap break-words text-on-surface">{report?.detail}</pre>
        </DialogBody>
        <DialogFooter>
          <Button variant="text" onClick={() => void copyDetail()}>{t("global.copy")}</Button>
          <Button onClick={() => setReport(null)}>{t("global.dismiss")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>
}
