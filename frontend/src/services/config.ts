/** The only place the backend address is read. vite.config.ts refuses to make
 * a production build without it. */
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");
