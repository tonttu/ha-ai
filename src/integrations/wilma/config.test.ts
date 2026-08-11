import { describe, expect, test } from "bun:test";
import { loadWilmaConfig } from "./config";

describe("Wilma configuration", () => {
  test("accepts structured school context and keeps it optional", () => {
    const config = loadWilmaConfig({
      students: [
        {
          id: "child-one",
          name: "Child One",
          school_context: {
            grade: " 5 ",
            groups: [" 5A ", "A2-saksa"],
            notes: " Iltapäiväkerho ",
          },
        },
        { id: "child-two", name: "Child Two" },
        {
          id: "child-three",
          name: "Child Three",
          school_context: { grade: "3" },
        },
      ],
    });

    expect(config.students[0]?.school_context).toEqual({
      grade: "5",
      groups: ["5A", "A2-saksa"],
      notes: "Iltapäiväkerho",
    });
    expect(config.students[1]?.school_context).toBeUndefined();
    expect(config.students[2]?.school_context).toEqual({
      grade: "3",
      groups: [],
    });
  });

  test("rejects empty school context values", () => {
    expect(() =>
      loadWilmaConfig({
        students: [
          { id: "child", name: "Child", school_context: { groups: [] } },
        ],
      }),
    ).toThrow("Invalid Wilma configuration");

    expect(() =>
      loadWilmaConfig({
        students: [
          {
            id: "child",
            name: "Child",
            school_context: { grade: "   " },
          },
        ],
      }),
    ).toThrow("Invalid Wilma configuration");
  });

  test("accepts a complete active-model pricing override", () => {
    const config = loadWilmaConfig({
      students: [{ id: "child", name: "Child" }],
      llm: {
        pricing: {
          input_per_million_usd: 0.2,
          cached_input_per_million_usd: 0.02,
          cache_write_input_per_million_usd: 0.25,
          output_per_million_usd: 1.2,
          long_context: {
            threshold_tokens: 272_000,
            input_multiplier: 2,
            output_multiplier: 1.5,
          },
        },
      },
    });

    expect(config.llm.pricing?.long_context?.threshold_tokens).toBe(272_000);
  });

  test("rejects invalid pricing values", () => {
    expect(() =>
      loadWilmaConfig({
        students: [{ id: "child", name: "Child" }],
        llm: {
          pricing: {
            input_per_million_usd: -1,
            output_per_million_usd: Number.POSITIVE_INFINITY,
          },
        },
      }),
    ).toThrow("Invalid Wilma configuration");
  });

  test("rejects unsafe, empty, and duplicate student identities", () => {
    for (const id of ["../../escape", "Child One", "child/one", ""]) {
      expect(() =>
        loadWilmaConfig({ students: [{ id, name: "Child" }] }),
      ).toThrow("Invalid Wilma configuration");
    }

    expect(() =>
      loadWilmaConfig({
        students: [
          { id: "child", name: "One" },
          { id: "child", name: "Two" },
        ],
      }),
    ).toThrow("Duplicate student id");
    expect(() =>
      loadWilmaConfig({ students: [{ id: "child", name: "   " }] }),
    ).toThrow("Invalid Wilma configuration");
  });

  test("rejects MQTT wildcards and unknown configuration keys", () => {
    expect(() =>
      loadWilmaConfig({
        students: [{ id: "child", name: "Child" }],
        mqtt: { topic_prefix: "ha-ai/+", discovery_prefix: "homeassistant" },
      }),
    ).toThrow("Invalid Wilma configuration");
    expect(() =>
      loadWilmaConfig({
        students: [{ id: "child", name: "Child", typo: true }],
      }),
    ).toThrow("Invalid Wilma configuration");
  });
});
