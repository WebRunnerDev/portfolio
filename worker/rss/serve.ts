import type { Post } from "@contracts/api/public"
import { isLang, type Lang } from "@contracts/lang"
import { MESSAGES } from "@contracts/messages"
import { blogFeed, feedPath, pageUrl } from "@contracts/meta"
import { PUBLIC_CACHE_CONTROL } from "../api/public"
import { readFeedPosts } from "../api/routes/public/posts"
import { isPreview } from "../meta/serve-page"
import { xml } from "../xml"

// GET /{lang}/rss.xml: RSS 2.0 of the Blog on a Lang (worker/README.md › RSS).

const PATH = /^\/([^/]+)\/rss\.xml$/

// How many of the newest Posts the feed carries.
export const FEED_SIZE = 20

// The Lang of a /{lang}/rss.xml path, or undefined for any other path.
export function rssLang(pathname: string): Lang | undefined {
  const lang = PATH.exec(pathname)?.[1]
  return isLang(lang) ? lang : undefined
}

function element(name: string, text: string, attrs = "") {
  return `<${name}${attrs}>${xml(text)}</${name}>`
}

// An EN copy (the Fallback) opens with the notice that the post is in
// English, on the feed's Lang.
function description(lang: Lang, post: Post) {
  if (!post.fallback) return post.excerpt
  return [MESSAGES[lang]["post.fallback"], post.excerpt]
    .filter(Boolean)
    .join(" ")
}

function item(origin: string, lang: Lang, post: Post) {
  const link = pageUrl(origin, lang, `blog/${encodeURIComponent(post.slug)}`)
  const text = description(lang, post)
  return [
    "<item>",
    element("title", post.title),
    element("link", link),
    element("guid", link, ' isPermaLink="true"'),
    element("pubDate", new Date(post.publishedAt).toUTCString()),
    text && element("description", text),
    ...post.tags.map((tag) => element("category", tag.name)),
    "</item>",
  ]
    .filter(Boolean)
    .join("")
}

// The feed of `posts` (newest first) on a Lang, titled and described as the
// Blog on that Lang.
export function rssFeed(origin: string, lang: Lang, posts: Post[]): string {
  const { title } = blogFeed(lang, "blog")!
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "<channel>",
    element("title", title),
    element("link", pageUrl(origin, lang, "blog")),
    element("description", MESSAGES[lang]["meta.blog"]),
    element("language", lang),
    `<atom:link href="${xml(origin + feedPath(lang))}" rel="self" type="application/rss+xml"/>`,
    ...posts.map((post) => item(origin, lang, post)),
    "</channel>",
    "</rss>",
  ].join("\n")
}

export async function serveRss(
  request: Request,
  env: Env,
  lang: Lang
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } })
  }
  const url = new URL(request.url)

  let posts: Post[]
  try {
    posts = await readFeedPosts(env.DB, lang, FEED_SIZE)
  } catch (error) {
    console.error("rss: no Posts from D1", error)
    return new Response(null, { status: 503 })
  }

  const headers = new Headers({
    "Content-Type": "application/rss+xml; charset=utf-8",
    "Cache-Control": PUBLIC_CACHE_CONTROL,
    "X-Content-Type-Options": "nosniff",
  })
  if (isPreview(url)) headers.set("X-Robots-Tag", "noindex")
  const body =
    request.method === "HEAD" ? null : rssFeed(url.origin, lang, posts)
  return new Response(body, { headers })
}
