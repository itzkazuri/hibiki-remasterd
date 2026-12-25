import { invoke, isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { APP_VERSION } from "@/lib/app-version";

export type LogLevel = "debug" | "info" | "warn" | "error";

type LogEntry = {
  time: string;
  level: LogLevel;
  target: string;
  message: string;
};

export type DiagnosticsInfo = {
  appVersion: string;
  os: string;
  arch: string;
  debugBuild: boolean;
  logDir: string | null;
  logFile: string | null;
  sidecarLogFile: string | null;
};

const BROWSER_LOG_KEY = "hibiki.log.ring";
const MAX_BUFFER_ENTRIES = 200;
const MAX_BUFFER_ENTRY_CHARS = 4000;
const MAX_FILE_MESSAGE_CHARS = 32 * 1024;
const MAX_REPORT_DETAIL_CHARS = 5000;
const MAX_REPORT_LOG_CHARS = 3500;
const ISSUE_BASE_URL = "https://github.com/itzkazuri/hibiki-remasterd/issues/new";

let memoryBuffer: LogEntry[] = [];
let loadedFromStorage = false;
let globalHandlersInstalled = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isLogEntry(value: unknown): value is LogEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.time === "string" &&
    (value.level === "debug" ||
      value.level === "info" ||
      value.level === "warn" ||
      value.level === "error") &&
    typeof value.target === "string" &&
    typeof value.message === "string"
  );
}

function loadBuffer(): LogEntry[] {
  if (loadedFromStorage) return memoryBuffer;
  loadedFromStorage = true;
  try {
    const raw = localStorage.getItem(BROWSER_LOG_KEY);
    if (!raw) return memoryBuffer;
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      memoryBuffer = parsed.filter(isLogEntry).slice(-MAX_BUFFER_ENTRIES);
    }
  } catch {
    // Browser storage can be unavailable or contain old data; keep the in-memory log.
  }
  return memoryBuffer;
}

function persistBuffer(): void {
  try {
    localStorage.setItem(BROWSER_LOG_KEY, JSON.stringify(memoryBuffer));
  } catch {
    // Storage quotas or privacy modes should never break the app while logging.
  }
}

export function formatError(value: unknown): string {
  if (value instanceof Error) return value.stack || value.message;
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return String(value);
  try {
    return JSON.stringify(value, null, 2) || String(value);
  } catch {
    return String(value);
  }
}

function truncate(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}\n[... truncated ${value.length - maxChars} characters]`;
}

/**
 * Records one English diagnostic entry. Logs are buffered in localStorage and
 * forwarded to the Tauri logger so crashes stay diagnosable after a restart.
 */
export function log(level: LogLevel, target: string, message: string): void {
  const text = typeof message === "string" ? message : String(message);
  const entry: LogEntry = {
    time: new Date().toISOString(),
    level,
    target,
    message: truncate(text, MAX_BUFFER_ENTRY_CHARS),
  };

  loadBuffer();
  memoryBuffer.push(entry);
  if (memoryBuffer.length > MAX_BUFFER_ENTRIES) {
    memoryBuffer.splice(0, memoryBuffer.length - MAX_BUFFER_ENTRIES);
  }
  persistBuffer();

  if (isTauri()) {
    void invoke("write_log", {
      level,
      target,
      message: truncate(text, MAX_FILE_MESSAGE_CHARS),
    }).catch(() => {
      // The Tauri log command should never throw back into UI code.
    });
  } else if (level === "error") {
    console.error(`[${target}] ${text}`);
  }
}

export const logger = {
  debug: (target: string, message: string) => log("debug", target, message),
  info: (target: string, message: string) => log("info", target, message),
  warn: (target: string, message: string) => log("warn", target, message),
  error: (target: string, message: string) => log("error", target, message),
};

export function logError(target: string, error: unknown, context?: string): string {
  const detail = formatError(error);
  const message = context ? `${context}: ${detail}` : detail;
  logger.error(target, message);
  return detail;
}

function fallbackDiagnostics(): DiagnosticsInfo {
  const platform =
    typeof navigator !== "undefined" ? navigator.platform || "unknown" : "unknown";
  return {
    appVersion: APP_VERSION,
    os: platform,
    arch: "unknown",
    debugBuild: Boolean(import.meta.env.DEV),
    logDir: null,
    logFile: null,
    sidecarLogFile: null,
  };
}

export async function getDiagnostics(): Promise<DiagnosticsInfo> {
  if (!isTauri()) return fallbackDiagnostics();
  try {
    const info = await invoke<DiagnosticsInfo>("get_diagnostics");
    return {
      ...fallbackDiagnostics(),
      ...info,
      appVersion: APP_VERSION,
    };
  } catch (error) {
    logger.warn("web:diagnostics", `Failed to read diagnostics: ${formatError(error)}`);
    return fallbackDiagnostics();
  }
}

export async function getRecentLogs(maxLines = 80): Promise<string> {
  if (isTauri()) {
    try {
      const tail = await invoke<string>("read_log_tail", { maxLines });
      if (typeof tail === "string" && tail.trim()) return tail;
    } catch (error) {
      logger.warn("web:diagnostics", `Failed to read the log file: ${formatError(error)}`);
    }
  }
  loadBuffer();
  return memoryBuffer
    .slice(-maxLines)
    .map((entry) => `${entry.time} ${entry.level.toUpperCase()} [${entry.target}] ${entry.message}`)
    .join("\n");
}

function fence(content: string, language = ""): string {
  const safe = content.replace(/```/g, "`` `");
  return `\`\`\`${language}\n${safe}\n\`\`\``;
}

export async function buildDiagnosticReport(title: string, detail = ""): Promise<string> {
  const [diagnostics, logs] = await Promise.all([
    getDiagnostics(),
    getRecentLogs(80),
  ]);
  const userAgent =
    typeof navigator !== "undefined" && navigator.userAgent
      ? navigator.userAgent
      : "unknown";
  const parts = [
    "### Summary",
    truncate(title || "Hibiki error", 300),
    "",
    "### Environment",
    `- App version: ${diagnostics.appVersion} (${diagnostics.debugBuild ? "debug" : "release"} build)`,
    `- OS: ${diagnostics.os} (${diagnostics.arch})`,
    `- Runtime: ${isTauri() ? "Tauri desktop" : "Web preview"}`,
    `- User agent: ${userAgent}`,
    `- Log directory: ${diagnostics.logDir ?? "unavailable"}`,
    `- Main log file: ${diagnostics.logFile ?? "unavailable"}`,
    `- Sidecar log file: ${diagnostics.sidecarLogFile ?? "unavailable"}`,
  ];
  if (detail.trim()) {
    parts.push("", "### Error details", fence(truncate(detail, MAX_REPORT_DETAIL_CHARS)));
  }
  if (logs.trim()) {
    parts.push("", "### Recent logs", fence(truncate(logs, MAX_REPORT_LOG_CHARS)));
  }
  return parts.join("\n");
}

export function buildGitHubIssueUrl(title: string, body: string): string {
  const url = new URL(ISSUE_BASE_URL);
  const issueTitle = title.trim() ? `[Bug] ${title.trim()}` : "[Bug] Hibiki issue";
  url.searchParams.set("title", truncate(issueTitle, 140));
  let maxBodyChars = Math.min(body.length, 4500);
  url.searchParams.set("body", truncate(body, maxBodyChars));
  // Keep the encoded URL within common server request-line limits so GitHub
  // does not reject the prefilled issue form with a 414 response.
  while (url.toString().length > 7500 && maxBodyChars > 400) {
    maxBodyChars = Math.floor(maxBodyChars * 0.75);
    url.searchParams.set("body", truncate(body, maxBodyChars));
  }
  return url.toString();
}

async function openExternalUrl(url: string): Promise<void> {
  if (isTauri()) {
    await openUrl(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export async function openLogFolder(): Promise<boolean> {
  if (!isTauri()) {
    logger.warn("web:logs", "The log folder can only be opened in the desktop app.");
    return false;
  }
  try {
    await invoke("open_log_folder");
    return true;
  } catch (error) {
    logger.error("web:logs", `Failed to open the log folder: ${formatError(error)}`);
    return false;
  }
}

export async function copyDiagnosticReport(title: string, detail = ""): Promise<boolean> {
  try {
    const report = await buildDiagnosticReport(title, detail);
    await navigator.clipboard.writeText(report);
    return true;
  } catch (error) {
    logger.warn("web:logs", `Failed to copy diagnostic details: ${formatError(error)}`);
    return false;
  }
}

export async function reportOnGitHub(title: string, detail = ""): Promise<string | null> {
  try {
    const body = await buildDiagnosticReport(title, detail);
    const url = buildGitHubIssueUrl(title, body);
    logger.info("web:report", "Opening the GitHub issue form.");
    await openExternalUrl(url);
    return url;
  } catch (error) {
    logger.error("web:report", `Failed to open the GitHub issue form: ${formatError(error)}`);
    return null;
  }
}

/**
 * Captures uncaught browser errors and unhandled promise rejections once.
 * Errors inside React trees are also logged by the error boundary.
 */
export function installGlobalErrorHandlers(): void {
  if (globalHandlersInstalled || typeof window === "undefined") return;
  globalHandlersInstalled = true;
  window.addEventListener("error", (event) => {
    const error = event.error ?? event.message;
    logError(
      "web:window",
      error,
      event.filename
        ? `Uncaught error at ${event.filename}:${event.lineno}:${event.colno}`
        : "Uncaught error",
    );
  });
  window.addEventListener("unhandledrejection", (event) => {
    logError("web:promise", event.reason, "Unhandled promise rejection");
  });
}

export function initLogger(): void {
  installGlobalErrorHandlers();
  logger.info("web:app", `Frontend initialized (Hibiki ${APP_VERSION}).`);
}
