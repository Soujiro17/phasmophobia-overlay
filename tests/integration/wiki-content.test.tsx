import { describe, expect, it } from "vitest";
import wiki from "../../content/source/wiki.json";
import { WikiJsonDataProvider } from "@phasmo/data";
import { buildWikiArticles, renderWikiMarkup } from "../../packages/ui/src/wiki-content.tsx";

describe("wiki presentation index", () => {
  it("keeps every raw entry available under an article", async () => {
    const entries = await new WikiJsonDataProvider(wiki).getEntries();
    const articles = buildWikiArticles(entries);
    expect(articles).toHaveLength(48);
    expect(articles.flatMap((article) => article.entries)).toHaveLength(entries.length);
    expect(articles.some((article) => article.title === "Información general")).toBe(true);
    expect(articles.some((article) => article.title === "Duración de la Cacería")).toBe(true);
  });

  it("renders wiki markup as React content instead of raw HTML", () => {
    const nodes = renderWikiMarkup(
      "<b>Importante</b><br><span onclick=\"openWikiPath('x')\">Aquí</span>",
    );
    expect(nodes).toHaveLength(3);
    expect(nodes[0]).toMatchObject({ type: "strong" });
    expect(nodes[1]).toMatchObject({ type: "br" });
    expect(nodes[2]).toMatchObject({ type: "span" });
  });
});
