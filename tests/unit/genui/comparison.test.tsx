import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { DataCards } from "../../../app/chat/cards.tsx";
import type { ToolPart } from "../../../app/chat/types.ts";
import type { FlightView } from "../../../server/domain/flights.ts";
import {
  type ComparisonSpec,
  findHighlights,
  parseComparison,
} from "../../../server/genui/comparison.ts";

const IDS = ["f1", "f2"];
type Elements = Parameters<typeof parseComparison>[0]["elements"];
const parse = (elements: Elements, root = "page") => parseComparison({ root, elements }, IDS);
const page = (...children: string[]) => ({ id: "page", type: "Stack", children });
const table = (id = "table") => ({ id, type: "Table", props: { rows: ["basicPrice"] } });

const MANY = Array.from({ length: 12 }, (_, i) => `t${i}`);

describe("the layout", () => {
  test("keeps known parts and drops everything the catalog does not know", () => {
    const spec = parse([page("table"), { ...table(), props: { rows: ["date"], price: "1 TL" } }]);
    expect(spec?.elements.table).toEqual({
      type: "Table",
      props: { rows: ["date"] },
      children: [],
    });
    expect(JSON.stringify(spec)).not.toContain("1 TL");
  });

  test("accepts null where a model leaves a field empty", () => {
    expect(
      parse([
        { ...page("table"), props: null },
        { ...table(), children: null },
      ]),
    ).not.toBeNull();
  });

  test.each<[string, Elements]>([
    ["is empty", []],
    ["has no root", [table()]],
    ["points to a missing part", [page("nope")]],
    ["uses an unknown part", [page("x"), { id: "x", type: "Html", props: { html: "<b>" } }]],
    ["asks for an unknown row", [page("x"), { id: "x", type: "Table", props: { rows: ["tax"] } }]],
    ["contains itself", [page("page")]],
    ["has a loop", [page("a"), { ...page("b"), id: "a" }, { ...page("a"), id: "b" }]],
    ["shows a part twice", [page("table", "table"), table()]],
    ["uses a name twice", [page("table"), table(), table()]],
    [
      "hides a part in one that draws no children",
      [{ id: "page", type: "Highlight", props: { by: "latest" }, children: ["table"] }, table()],
    ],
    ["leaves a part out", [page(), table()]],
    [
      "shows no flight at all",
      [page("x"), { id: "x", type: "Highlight", props: { by: "latest" } }],
    ],
    ["names a part after an object method", [page("constructor"), table()]],
    ["is too large", [page(...MANY), ...MANY.map((id) => table(id))]],
    [
      "names a flight that is not compared",
      [page("x"), { id: "x", type: "FareRules", props: { flightId: "f9" } }],
    ],
  ])("is refused when it %s", (_, elements) => {
    expect(parse(elements)).toBeNull();
  });
});

test("a criterion has a winner only when one flight is ahead of all others", () => {
  const flight = (id: string, priceBasic: number, departsAt: number) =>
    ({
      id,
      priceBasic,
      priceFlex: 200,
      departsAt,
      estimatedDepartsAt: departsAt,
      arrivesAt: departsAt + 60,
    }) as FlightView;
  expect(findHighlights([flight("a", 150, 1), flight("b", 100, 2)])).toEqual({
    cheapestBasic: "b",
    earliest: "a",
    latest: "b",
  });
  // Two flights share the lowest price.
  const shared = findHighlights([flight("a", 100, 1), flight("b", 100, 2), flight("c", 150, 3)]);
  expect(shared).toEqual({ earliest: "a", latest: "c" });
});

describe("the screen", () => {
  const offer = (flightId: string, day: string, basicPrice: string) => ({
    flightId,
    flightNumber: "YLK 301",
    from: "İstanbul (IST)",
    to: "İzmir (ADB)",
    departure: `2027-01-${day} 10:30`,
    arrival: `2027-01-${day} 11:40`,
    status: "scheduled",
    basicPrice,
    flexPrice: "1.900 TL",
    seatsLeft: 40,
  });
  const draw = (spec: ComparisonSpec | null) =>
    renderToStaticMarkup(
      <DataCards
        part={
          {
            type: "tool-show_comparison",
            toolCallId: "call",
            state: "output-available",
            input: {},
            output: {
              ok: true,
              data: {
                flights: [offer("f1", "04", "1.472 TL"), offer("f2", "05", "1.390 TL")],
                winners: { cheapestBasic: "f2" },
                spec,
              },
            },
          } as unknown as ToolPart
        }
      />,
    );

  test("takes every value from the flights", () => {
    const html = draw({
      root: "page",
      elements: {
        page: { type: "Stack", props: {}, children: ["best", "tie", "table"] },
        best: { type: "Highlight", props: { by: "cheapestBasic", price: "1 TL" }, children: [] },
        tie: { type: "Highlight", props: { by: "shortest" }, children: [] },
        table: { type: "Table", props: { rows: ["duration", "basicPrice"] }, children: [] },
      },
    });
    expect(html).toContain("En ucuz Basic");
    expect(html).toContain("5 Ocak");
    expect(html).toContain("1.472 TL");
    expect(html).toContain("1 sa 10 dk");
    expect(html).not.toContain(">1 TL");
    expect(html).not.toContain(", 1 TL");
    expect(html).not.toContain("En kısa süren");
  });

  test("falls back to the plain list without a usable layout", () => {
    const html = draw(null);
    expect(html).not.toContain("<table");
    expect(html.match(/<li/g)).toHaveLength(2);
  });
});
