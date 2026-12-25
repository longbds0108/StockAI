import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

it("a form handled in the browser uses <Form>: a press before the page is ready must not submit it natively", () => {
  const raw = ["app", "components"].flatMap((dir) =>
    readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".tsx") && !f.endsWith("ui/Form.tsx"))
      .map((f) => path.join(dir, f))
      .filter((f) => /<form\b(?:(?!action=|<\/form>|role=)[\s\S]){0,200}?onSubmit/.test(readFileSync(path.join(root, f), "utf8"))),
  );
  expect(raw).toEqual([]);
});
