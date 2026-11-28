// Public viewer configuration (safe to publish — NEVER put secrets or tokens here).
window.ONSLOW_VIEWER_CONFIG = {
  // Relative path to the sanitized availability snapshot published by GitHub Actions.
  dataUrl: "./data/availability.json",

  // Optional Cloudflare Worker URL that triggers an on-demand live refresh
  // in the private onslowtracker repository (see worker/README.md).
  // Example: "https://onslow-refresh-proxy.<your-subdomain>.workers.dev"
  refreshApiUrl: "",

  // When refreshApiUrl is set, automatically request a live refresh on page load
  // if the snapshot is older than this many minutes (set to 0 to disable auto-trigger).
  autoRefreshAfterMinutes: 15
};
