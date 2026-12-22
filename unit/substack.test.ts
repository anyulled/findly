import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isLikelySubstackPodcast,
  isSubstackPodcastEvent,
  isSubstackUrl,
  normalizeSubstackPostsApiUrl,
  packLocationAndImage,
  unpackLocationAndImage,
  parseSubstackPostsJson,
  parseSubstackRssFeed,
  parseSubstackFeed,
  sortSubstackPostsReverseChronological,
} from "../src/lib/substack";

describe("substack utilities", () => {
  it("detects Substack URLs accurately", () => {
    assert.equal(isSubstackUrl("https://etsideusnondaretur.substack.com/feed"), true);
    assert.equal(isSubstackUrl("https://etsideusnondaretur.substack.com/api/v1/posts"), true);
    assert.equal(isSubstackUrl("https://substack.com/@user"), true);
    assert.equal(isSubstackUrl("https://custom.domain.com/api/v1/posts"), true);
    assert.equal(isSubstackUrl("https://lu.ma/bcnjs"), false);
    assert.equal(isSubstackUrl(""), false);
    assert.equal(isSubstackUrl(null), false);
    assert.equal(isSubstackUrl("not-a-url"), false);
  });

  it("normalizes Substack feed URLs to /api/v1/posts", () => {
    assert.equal(
      normalizeSubstackPostsApiUrl("https://etsideusnondaretur.substack.com/feed"),
      "https://etsideusnondaretur.substack.com/api/v1/posts",
    );
  });

  it("packs and unpacks location and cover image URL", () => {
    assert.equal(
      packLocationAndImage("", "https://substackcdn.com/image/cover.jpg"),
      "https://substackcdn.com/image/cover.jpg",
    );
    assert.equal(
      packLocationAndImage("Barcelona", "https://substackcdn.com/image/cover.jpg"),
      "Barcelona\nhttps://substackcdn.com/image/cover.jpg",
    );
    assert.equal(packLocationAndImage("Barcelona", null), "Barcelona");

    assert.deepEqual(unpackLocationAndImage("https://substackcdn.com/image/cover.jpg"), {
      place: "",
      imageUrl: "https://substackcdn.com/image/cover.jpg",
    });
    assert.deepEqual(unpackLocationAndImage("Barcelona\nhttps://substackcdn.com/image/cover.jpg"), {
      place: "Barcelona",
      imageUrl: "https://substackcdn.com/image/cover.jpg",
    });
    assert.deepEqual(unpackLocationAndImage("Barcelona"), { place: "Barcelona" });
    assert.deepEqual(unpackLocationAndImage(""), { place: "" });
  });

  it("parses Substack /api/v1/posts JSON array and object wrapper", () => {
    const raw = JSON.stringify([
      {
        id: 192356480,
        title: "La eternidad está en el presente &amp; más&#x2014;hoy &#8212;",
        description: "De la cinta de Moebius al presente continuo en nuestro día a día",
        canonical_url: "https://etsideusnondaretur.substack.com/p/la-eternidad",
        post_date: "2026-03-28T09:15:10.742Z",
        cover_image: "https://substackcdn.com/image/fetch/cover1.jpg",
      },
      {
        slug: "segundo-articulo",
        title: "Segundo artículo",
        subtitle: "<p>Subtítulo con HTML</p>",
        podcast_episode_image_url: "https://substackcdn.com/image/fetch/podcast.jpg",
      },
      {
        title: "",
      },
      null,
    ]);

    const items = parseSubstackPostsJson(raw, "https://etsideusnondaretur.substack.com/api/v1/posts");
    assert.equal(items.length, 2);
    assert.deepEqual(items[0], {
      uid: "192356480",
      title: "La eternidad está en el presente & más—hoy —",
      description: "De la cinta de Moebius al presente continuo en nuestro día a día",
      url: "https://etsideusnondaretur.substack.com/p/la-eternidad",
      publishedAt: "2026-03-28T09:15:10.742Z",
      coverImage: "https://substackcdn.com/image/fetch/cover1.jpg",
      contentType: "article",
    });
    assert.equal(items[1]?.url, "https://etsideusnondaretur.substack.com/p/segundo-articulo");
    assert.equal(items[1]?.description, "Subtítulo con HTML");
    assert.equal(items[1]?.coverImage, "https://substackcdn.com/image/fetch/podcast.jpg");

    const wrapped = parseSubstackFeed(
      JSON.stringify({ posts: [{ title: "Desde objeto", body_html: "<p>Texto</p>" }] }),
      "https://etsideusnondaretur.substack.com/api/v1/posts",
    );
    assert.equal(wrapped.length, 1);
    assert.equal(wrapped[0]?.url, "https://etsideusnondaretur.substack.com");
    assert.equal(wrapped[0]?.coverImage, null);
  });

  it("parses Substack RSS feed XML with itunes:image, enclosure, img, and channel fallback", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:content="http://purl.org/rss/1.0/modules/content/">
        <channel>
          <image><url>https://substackcdn.com/image/channel-default.png</url></image>
          <item>
            <title><![CDATA[La eternidad está en el presente]]></title>
            <description><![CDATA[De la cinta de Moebius al presente continuo]]></description>
            <link>https://etsideusnondaretur.substack.com/p/la-eternidad</link>
            <guid isPermaLink="false">https://etsideusnondaretur.substack.com/p/la-eternidad</guid>
            <pubDate>Sat, 28 Mar 2026 09:15:10 GMT</pubDate>
            <enclosure url="https://substackcdn.com/image/enclosure.jpg" length="0" type="image/jpeg"/>
          </item>
          <item>
            <title>Con itunes image</title>
            <content:encoded><![CDATA[<p>Contenido largo</p>]]></content:encoded>
            <itunes:image href="https://substackcdn.com/image/itunes.png"/>
          </item>
          <item>
            <title>Con img en contenido</title>
            <description><![CDATA[<p>Texto <img src="https://substackcdn.com/image/inline.png"/></p>]]></description>
          </item>
          <item>
            <title>Sin imagen propia</title>
            <description>Usa imagen del canal</description>
          </item>
        </channel>
      </rss>`;

    const items = parseSubstackRssFeed(xml, "https://etsideusnondaretur.substack.com/feed");
    assert.equal(items.length, 4);
    assert.equal(items[0]?.title, "La eternidad está en el presente");
    assert.equal(items[0]?.description, "De la cinta de Moebius al presente continuo");
    assert.equal(items[0]?.coverImage, "https://substackcdn.com/image/enclosure.jpg");
    assert.equal(items[1]?.coverImage, "https://substackcdn.com/image/itunes.png");
    assert.equal(items[2]?.coverImage, "https://substackcdn.com/image/inline.png");
    assert.equal(items[3]?.coverImage, "https://substackcdn.com/image/channel-default.png");

    assert.equal(parseSubstackFeed(xml, "https://etsideusnondaretur.substack.com/feed").length, 4);
  });

  it("sorts Substack posts reverse chronologically", () => {
    const posts = [
      { uid: "1", title: "Older", description: "", url: "", publishedAt: "2026-01-01T00:00:00.000Z", coverImage: null },
      { uid: "2", title: "Newer", description: "", url: "", publishedAt: "2026-03-01T00:00:00.000Z", coverImage: null },
      { uid: "3", title: "Middle", description: "", url: "", publishedAt: "2026-02-01T00:00:00.000Z", coverImage: null },
    ];
    const sorted = sortSubstackPostsReverseChronological(posts);
    assert.deepEqual(sorted.map((p) => p.uid), ["2", "3", "1"]);
  });

  it("prefers full body_html over short description, preserves up to 3000 chars, and detects podcasts", () => {
    const longNotes = "Unamuno, Heidegger, Sartre y Lévinas exploran la finitud humana. ".repeat(35).trim();
    const raw = JSON.stringify({
      posts: [
        {
          id: 230265356,
          type: "podcast",
          title: "«¡No quiero morirme!»",
          description: "Son las tres de la madrugada.",
          body_html: `<p>${longNotes}</p><p>🎧 Escucha el episodio.</p>`,
          podcast_url: "https://anchor.fm/s/123/play.m4a",
          canonical_url: "https://etsideusnondaretur.substack.com/p/unamuno",
          post_date: "2026-12-21T08:00:00.000Z",
        },
        {
          id: 230265357,
          title: "Muy largo",
          body_html: `<p>${"x".repeat(3500)}</p>`,
        },
      ],
    });
    const items = parseSubstackPostsJson(raw, "https://etsideusnondaretur.substack.com/api/v1/posts");
    assert.equal(items[0]?.contentType, "podcast");
    assert.ok((items[0]?.description.length ?? 0) > 1500);
    assert.match(items[0]?.description ?? "", /Unamuno, Heidegger, Sartre/);
    assert.equal(items[1]?.contentType, "article");
    assert.equal(items[1]?.description.length, 3000);

    const rss = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:content="http://purl.org/rss/1.0/modules/content/">
        <channel><item>
          <title>Episodio en RSS</title>
          <description>Resumen corto.</description>
          <content:encoded><![CDATA[<p>Notas completas del episodio con detalles sobre Heidegger y Sartre.</p>]]></content:encoded>
          <enclosure url="https://cdn.example.com/audio.mp3" length="123" type="audio/mpeg"/>
        </item></channel>
      </rss>`;
    const rssItems = parseSubstackRssFeed(rss, "https://etsideusnondaretur.substack.com/feed");
    assert.equal(rssItems[0]?.contentType, "podcast");
    assert.match(rssItems[0]?.description ?? "", /Notas completas del episodio/);

    assert.equal(isLikelySubstackPodcast({ title: "Charla", description: "🎧 Escucha el episodio completo" }), true);
    assert.equal(isLikelySubstackPodcast({ title: "Ensayo escrito", description: "Reflexión semanal." }), false);
    assert.equal(isSubstackPodcastEvent({ contentType: "podcast", title: "Finitud", description: "Ideas de Unamuno." }), true);
    assert.equal(isSubstackPodcastEvent({ contentType: "article", title: "Reflexión", description: "Primer episode de la serie." }), false);
    assert.equal(isSubstackPodcastEvent({ title: "Charla", description: "🎧 Escucha el episodio completo" }), true);
  });
});
