import { describe, expect, test } from "bun:test";
import {
  compactSearchText,
  createSearchDocument,
  foldSearchText,
  matchesSearchText,
  romanizeSearchVariants,
  searchQueryVariants,
} from "../src/lib/search/index.ts";
import { pickBestRecord } from "../src/lib/lyrics-core.ts";
import {
  filterTracks,
  matchesQuery,
  matchesText,
  normalizeText,
} from "../src/lib/track-filter.ts";

describe("search normalization", () => {
  test("folds case, width, diacritics, and separators", () => {
    expect(foldSearchText("  Nod—Krai  ")).toBe("nod krai");
    expect(compactSearchText("nod-krai")).toBe("nodkrai");
    expect(foldSearchText("Café Straße")).toBe("cafe strasse");
    expect(foldSearchText("ＡＢＣ　１２")).toBe("abc 12");
    expect(normalizeText("Café")).toBe("cafe");
  });

  test("deduplicates native and romanized forms", () => {
    expect(createSearchDocument("Nodkrai").forms.map((form) => form.text)).toEqual([
      "nodkrai",
    ]);
    expect(romanizeSearchVariants("Привет")).toEqual(["privet"]);
  });

  test("builds remote-search fallback query variants", () => {
    expect(searchQueryVariants("nod-krai")).toEqual(["nod-krai", "nodkrai"]);
    expect(searchQueryVariants("Привет")).toContain("privet");
    expect(searchQueryVariants("周杰伦")).toContain("zhou jie lun");
    expect(searchQueryVariants("周杰伦")).toContain("zhoujielun");
    expect(searchQueryVariants("   ")).toEqual([]);
  });
});

describe("separator and typo matching", () => {
  test("matches hyphenated and joined spellings in both directions", () => {
    expect(matchesSearchText("nodkrai", "nod-krai")).toBe(true);
    expect(matchesSearchText("Nodkrai", "nod_krai")).toBe(true);
    expect(matchesSearchText("Nod Kraj", "nodkrai")).toBe(true);
    expect(matchesSearchText("nod-krai", "nodkrai")).toBe(true);
    expect(matchesSearchText("other song", "nod-krai")).toBe(false);
  });

  test("accepts adjacent transpositions and small typos", () => {
    expect(matchesSearchText("nodkrai", "nodkari")).toBe(true);
    expect(matchesSearchText("nodkrai", "nodkri")).toBe(true);
    expect(matchesSearchText("nodkrai", "nodkrei")).toBe(true);
    expect(matchesSearchText("nod krai", "nodkri")).toBe(true);
    expect(matchesSearchText("completely unrelated", "nodkari")).toBe(false);
  });

  test("keeps short queries focused", () => {
    expect(matchesSearchText("nodkrai", "nod")).toBe(true);
    expect(matchesSearchText("nodkrai", "krai")).toBe(true);
    expect(matchesSearchText("nodkrai", "xyz")).toBe(false);
  });
});

describe("Cyrillic and Greek romanization", () => {
  test("matches Russian native and Latin queries both ways", () => {
    expect(matchesSearchText("Привет", "privet")).toBe(true);
    expect(matchesSearchText("privet", "Привет")).toBe(true);
    expect(matchesSearchText("Толстой", "tolstoi")).toBe(true);
    expect(matchesSearchText("Алёна", "alena")).toBe(true);
    expect(matchesSearchText("Евгений", "yevgeny")).toBe(true);
  });

  test("handles other Cyrillic and Greek spellings", () => {
    expect(matchesSearchText("Україна", "ukraina")).toBe(true);
    expect(matchesSearchText("Ёлка", "elka")).toBe(true);
    expect(matchesSearchText("Ёлка", "yolka")).toBe(true);
    expect(matchesSearchText("Αθήνα", "athina")).toBe(true);
    expect(matchesSearchText("Αθήνα", "athena")).toBe(true);
  });
});

describe("Japanese, Chinese, and Korean matching", () => {
  test("matches kana and romanized Japanese", () => {
    expect(matchesSearchText("さくら", "sakura")).toBe(true);
    expect(matchesSearchText("サクラ", "sakura")).toBe(true);
    expect(matchesSearchText("がっこう", "gakkou")).toBe(true);
    expect(matchesSearchText("がっこう", "gakko")).toBe(true);
    expect(matchesSearchText("コーヒー", "kohi")).toBe(true);
    expect(matchesSearchText("ラーメン", "ramen")).toBe(true);
    expect(matchesSearchText("恋する", "suru")).toBe(true);
    expect(matchesSearchText("恋する", "恋")).toBe(true);
  });

  test("matches Hanzi through pinyin and native queries", () => {
    expect(matchesSearchText("周杰伦", "zhou jie lun")).toBe(true);
    expect(matchesSearchText("周杰倫", "zhoujielun")).toBe(true);
    expect(matchesSearchText("重庆音乐", "chongqing yinyue")).toBe(true);
    expect(matchesSearchText("周杰伦 晴天", "杰伦")).toBe(true);
    expect(matchesSearchText("周杰伦 Jay Chou", "jay chou")).toBe(true);
  });

  test("matches Hangul and romanized Korean", () => {
    expect(matchesSearchText("사랑", "sarang")).toBe(true);
    expect(matchesSearchText("한국", "hanguk")).toBe(true);
    expect(matchesSearchText("서울", "seoul")).toBe(true);
    expect(matchesSearchText("부산", "busan")).toBe(true);
    expect(matchesSearchText("재현", "jaehyeon")).toBe(true);
  });
});

describe("library and lyrics integration", () => {
  const tracks = [
    {
      id: "1",
      path: "/music/nodkrai.m4a",
      title: "Nodkrai",
      artist: "Some Artist",
      album: "Some Album",
      duration: 200,
    },
    {
      id: "2",
      path: "/music/privet.m4a",
      title: "Привет",
      artist: "Kino",
      album: "Album",
      duration: 180,
    },
    {
      id: "3",
      path: "/music/sakura.m4a",
      title: "さくら",
      artist: "Japanese Artist",
      album: "Album",
      duration: 240,
    },
  ];

  test("filters library tracks with punctuation-insensitive queries", () => {
    expect(filterTracks(tracks, { query: "nod-krai" })).toEqual([tracks[0]]);
    expect(matchesQuery(tracks[0], "nodkrai")).toBe(true);
    expect(matchesText("Nod Kraj", "nodkrai")).toBe(true);
  });

  test("filters library tracks across scripts", () => {
    expect(filterTracks(tracks, { query: "privet" })).toEqual([tracks[1]]);
    expect(filterTracks(tracks, { query: "привет" })).toEqual([tracks[1]]);
    expect(filterTracks(tracks, { query: "sakura" })).toEqual([tracks[2]]);
  });

  test("uses the shared matching rules for lyrics candidates", () => {
    const record = {
      id: 42,
      trackName: "Nodkrai",
      artistName: "Some Artist",
      duration: 200,
      syncedLyrics: "[00:01.00]first line",
    };
    expect(
      pickBestRecord([record], {
        title: "nod-krai",
        artist: "Some Artist",
        duration: 200,
      }),
    ).toBe(record);
  });
});
