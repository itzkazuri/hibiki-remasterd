import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { M3eProvider } from "@/components/m3e/m3e-provider";
import { GlobalErrorBoundary } from "@/components/global-error-boundary";
import { initI18n } from "@/lib/i18n";
import { router } from "@/router";
import "./App.css";

function render() {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <M3eProvider>
        <GlobalErrorBoundary>
          <RouterProvider router={router} />
        </GlobalErrorBoundary>
      </M3eProvider>
    </React.StrictMode>,
  );
}

// Load the saved UI language before the first paint to avoid a flash of the
// wrong locale. Rendering still proceeds if storage or i18n initialization errors.
void initI18n().then(render, render);
