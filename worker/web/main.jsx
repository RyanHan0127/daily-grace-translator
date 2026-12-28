import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";
import "./styles.css";

const boot = window.__BIBLE_BOOTSTRAP__;
const rootEl = document.getElementById("root");

if (rootEl && boot) {
  createRoot(rootEl).render(<App boot={boot} />);
}
