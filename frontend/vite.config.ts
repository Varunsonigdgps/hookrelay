import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development (npm run dev) the dashboard runs on :5173 and forwards API calls to the
// FastAPI server on :8000. In production FastAPI serves the built files itself at /ui.
const apiPaths = ["/sources", "/subscribers", "/events", "/deliveries", "/metrics", "/hooks", "/health"];

export default defineConfig({
  base: "/ui/",
  plugins: [react()],
  server: {
    proxy: Object.fromEntries(apiPaths.map((p) => [p, "http://localhost:8000"])),
  },
});
