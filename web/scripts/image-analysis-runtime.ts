// Bundled entry points and dish-thread.js are emitted into the same directory.
process.env.SEEDBUDDY_IMAGE_ANALYSIS_URL ??= new URL(
  "./dish-thread.js",
  import.meta.url,
).href;
