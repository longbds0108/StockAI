import texts from "./vi.json";

export const messages = texts;

/** Shows nothing. Rendered through next/dynamic it makes the server name this file in the page, so it loads at once. */
export default function Texts() {
  return null;
}
