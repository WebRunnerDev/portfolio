// For import.meta.glob.
/// <reference types="vite/client" />

import { describe, expect, it } from "vitest"
import { SITEMAP_PATH } from "../sitemap/serve"

// The zone's WAF custom rule `Block scanner paths` blocks on webrunner.dev
// every path with a file extension outside this list, except under /assets/,
// /media/, /cdn-cgi/ and /.well-known/ (docs/security/cloudflare.md). A file
// served from elsewhere with another extension is blocked before the Worker:
// add the extension to the rule in the dashboard first, then here.
const ALLOWED_EXTENSIONS = ["txt", "xml", "pdf", "ico", "svg", "png"]

const extension = (path: string) => {
  const segment = path.slice(path.lastIndexOf("/") + 1)
  const dot = segment.lastIndexOf(".")
  return dot === -1 ? "" : segment.slice(dot + 1).toLowerCase()
}

// Keys only: the files are never loaded. `_headers` and the like are
// configuration that Static Assets never serves (and the rule blocks `/_*`).
const publicFiles = Object.keys(import.meta.glob("/public/**/*")).filter(
  (file) => !file.startsWith("/public/_")
)

describe("WAF rule for webrunner.dev", () => {
  it("finds the files in public/", () => {
    expect(publicFiles).toContain("/public/robots.txt")
  })

  it.each(publicFiles)("lets %s through", (file) => {
    expect(ALLOWED_EXTENSIONS).toContain(extension(file))
  })

  it.each([
    SITEMAP_PATH,
    // worker/rss/serve.ts, worker/cv-pdf/serve.ts
    "/en/rss.xml",
    "/en/cv.pdf",
  ])("lets the Worker's %s through", (path) => {
    expect(ALLOWED_EXTENSIONS).toContain(extension(path))
  })
})
