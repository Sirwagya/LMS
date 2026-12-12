import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Set LMS_API_ORIGIN (e.g. https://lms.example.com) to proxy /api to a
  // deployed backend while running the web app locally.
  server: {
    proxy: {
      "/api": process.env.LMS_API_ORIGIN || "http://127.0.0.1:3001",
    },
  },
});
