import fs from "node:fs";
import { describe, expect, it } from "vitest";

const files = (dir, ext) => fs.readdirSync(new URL(dir, import.meta.url)).filter((f) => f.endsWith(ext)).sort();

describe("rollback das pendentes", () => {
  it("toda pendente tem um .down.sql e não sobra rollback órfão", () => {
    const pending = files("../../supabase/pending/", ".sql").map((f) => f.replace(/\.sql$/, ".down.sql"));
    expect(files("../../supabase/pending/rollback/", ".sql")).toEqual(pending);
  });
});
