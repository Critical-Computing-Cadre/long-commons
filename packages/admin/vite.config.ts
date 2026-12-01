import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the app runs here, and asks `commons admin` for /api. Built, `commons admin`
// serves it itself, so the two always share an address.
const proxy = { "/api": process.env.ADMIN_API ?? "http://127.0.0.1:5190" };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { host: "127.0.0.1", port: 5191, strictPort: true, proxy },
});
