const renderUrl = process.env.RENDER_API_URL;
if (!renderUrl) throw new Error("Set RENDER_API_URL to the HTTPS origin of the Render API.");

const upstream = new URL(renderUrl);
if (upstream.protocol !== "https:" || upstream.username || upstream.password ||
    upstream.pathname !== "/" || upstream.search || upstream.hash) {
  throw new Error("RENDER_API_URL must be an HTTPS origin without credentials or a path.");
}

export const config = {
  framework: "vite",
  installCommand: "npm ci --include=dev --no-audit",
  buildCommand: "npm run build -w @nest/web",
  outputDirectory: "apps/web/dist",
  rewrites: [{ source: "/api/v1/:path*", destination: `${upstream.origin}/api/v1/:path*` }],
};
