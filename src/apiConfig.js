// src/apiConfig.js
// Backend runs on 5050 by default (macOS AirPlay occupies 5000).
// Override at build time with VITE_API_BASE_URL if your backend uses a different host/port.
export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5050/api";
