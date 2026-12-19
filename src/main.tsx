import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { M3eProvider } from "@/components/m3e/m3e-provider";
import { router } from "@/router";
import "./App.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <M3eProvider>
      <RouterProvider router={router} />
    </M3eProvider>
  </React.StrictMode>,
);
