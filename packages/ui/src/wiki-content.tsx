import type { ReactNode } from "react";
import type { WikiEntry } from "@phasmo/data";

export type WikiArticle = Readonly<{
  key: string;
  title: string;
  entries: readonly WikiEntry[];
}>;

const wikiTitlePattern = /_title\}\}$/u;
const wikiTagPattern = /<\/?(?:br|b|strong|i|em|span|a)\b[^>]*\/?>/giu;
const wikiExternalHrefPattern = /\bhref\s*=\s*["'](https?:\/\/[^"']+)["']/iu;

const withoutAccents = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLocaleLowerCase();

function decodeWikiEntities(value: string): string {
  return value
    .replace(/&nbsp;/giu, " ")
    .replace(/&amp;/giu, "&")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">")
    .replace(/&quot;/giu, '"')
    .replace(/&#39;|&apos;/giu, "'")
    .replace(/&#(\d+);/gu, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/giu, (_match, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    );
}

export function isWikiTitleKey(key: string): boolean {
  return wikiTitlePattern.test(key);
}

/** Groups every raw entry under the preceding title without changing it. */
export function buildWikiArticles(entries: readonly WikiEntry[]): WikiArticle[] {
  const articles: WikiArticle[] = [];
  const looseEntries: WikiEntry[] = [];
  let current: { key: string; title: string; entries: WikiEntry[] } | undefined;
  for (const entry of entries) {
    if (isWikiTitleKey(entry.key)) {
      if (current) articles.push(current);
      else if (looseEntries.length) {
        articles.push({
          key: "__wiki_general__",
          title: "Información general",
          entries: looseEntries.splice(0),
        });
      }
      current = { key: entry.key, title: entry.value, entries: [entry] };
    } else if (current) {
      current.entries.push(entry);
    } else looseEntries.push(entry);
  }
  if (current) articles.push(current);
  if (looseEntries.length)
    articles.push({ key: "__wiki_general__", title: "Información general", entries: looseEntries });
  return articles;
}

export function searchWikiArticles(articles: readonly WikiArticle[], query: string): WikiArticle[] {
  const normalized = withoutAccents(query.trim());
  if (!normalized) return [...articles];
  return articles.filter((article) =>
    withoutAccents(
      `${article.key} ${article.title} ${article.entries.map((entry) => entry.value).join(" ")}`,
    ).includes(normalized),
  );
}

/** Returns the most useful guides for an existing ghost/map/equipment context. */
export function relatedWikiArticles(
  articles: readonly WikiArticle[],
  tokens: readonly string[],
  sharedPrefixes: readonly string[],
  limit = 8,
): WikiArticle[] {
  const normalizedTokens = tokens.map(withoutAccents).filter(Boolean);
  const normalizedPrefixes = sharedPrefixes.map(withoutAccents).filter(Boolean);
  return articles
    .map((article, index) => {
      const key = withoutAccents(article.key);
      const text = withoutAccents(
        `${article.title} ${article.entries.map((entry) => entry.value).join(" ")}`,
      );
      let score = 0;
      for (const token of normalizedTokens) {
        if (key.includes(token)) score += 8;
        else if (text.includes(token)) score += 3;
      }
      for (const prefix of normalizedPrefixes) if (key.includes(prefix)) score += 2;
      return { article, score, index };
    })
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, limit)
    .map(({ article }) => article);
}

type WikiAstNode =
  | { kind: "text"; value: string }
  | { kind: "break" }
  | { kind: "element"; tag: "b" | "i" | "span" | "a"; href?: string; children: WikiAstNode[] };

function parseWikiMarkup(value: string): WikiAstNode[] {
  const root: WikiAstNode[] = [];
  const stack: Array<{ children: WikiAstNode[]; node?: WikiAstNode }> = [{ children: root }];
  let cursor = 0;
  const markup = value.replace(/\*\*(.+?)\*\*/gu, "<b>$1</b>");
  for (const match of markup.matchAll(wikiTagPattern)) {
    const index = match.index ?? cursor;
    if (index > cursor)
      stack.at(-1)!.children.push({ kind: "text", value: markup.slice(cursor, index) });
    const token = match[0];
    if (/^<br/iu.test(token)) {
      stack.at(-1)!.children.push({ kind: "break" });
    } else if (/^<\//u.test(token)) {
      if (stack.length > 1) stack.pop();
    } else {
      const tag = token.match(/^<([a-z]+)/iu)?.[1]?.toLocaleLowerCase();
      if (
        tag === "b" ||
        tag === "strong" ||
        tag === "i" ||
        tag === "em" ||
        tag === "span" ||
        tag === "a"
      ) {
        const elementTag: "b" | "i" | "span" | "a" =
          tag === "strong" ? "b" : tag === "em" ? "i" : tag;
        const node: Extract<WikiAstNode, { kind: "element" }> = {
          kind: "element",
          tag: elementTag,
          children: [],
        };
        if (elementTag === "a") {
          const href = token.match(wikiExternalHrefPattern)?.[1];
          if (href) node.href = href;
        }
        stack.at(-1)!.children.push(node);
        if (!/\/\s*>$/u.test(token)) stack.push({ children: node.children, node });
      }
    }
    cursor = index + token.length;
  }
  if (cursor < markup.length)
    stack.at(-1)!.children.push({ kind: "text", value: markup.slice(cursor) });
  return root;
}

function renderWikiNodes(nodes: readonly WikiAstNode[], prefix: string): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${prefix}-${index}`;
    if (node.kind === "text") return decodeWikiEntities(node.value);
    if (node.kind === "break") return <br key={key} />;
    const children = renderWikiNodes(node.children, key);
    if (node.tag === "b") return <strong key={key}>{children}</strong>;
    if (node.tag === "i") return <em key={key}>{children}</em>;
    if (node.tag === "a") {
      return (
        <span
          key={key}
          className="wiki-external-link"
          title={node.href ? "Enlace externo (requiere conexión)" : undefined}
        >
          {children}
        </span>
      );
    }
    return <span key={key}>{children}</span>;
  });
}

/** Safe renderer for the small HTML subset present in wiki.json. */
export function renderWikiMarkup(value: string, keyPrefix = "wiki"): ReactNode[] {
  return renderWikiNodes(parseWikiMarkup(value), keyPrefix);
}
