import { expect, it } from "vitest";
import { addressQr } from "@/lib/qr";

// one row of the code per word. A QR reader (Chrome's BarcodeDetector) read this very picture as the address below
const READ_BY_A_READER = `
  1fc7367f 1055ab41 174d115d 174d3d5d 1758375d 1045ab41 1fd5557f 000cee00 154cca12 0782c869
  1dd5ddd5 1cb19a0a 0545d269 0424f869 00c4dddd 1a1a9a0a 1a57da68 0c24d869 17ecccef 0a35fdea
  1467d1f9 0010f919 1fc1cf51 104cff1b 175159f8 1749999b 175c1391 104d391a 1fd3111b
`.trim().split(/\s+/);

it("draws the code that a reader reads as this address", () => {
  const rows = addressQr("0x00112233445566778899aAbBcCdDeEfF00112233").map((row) => parseInt(row.map(Number).join(""), 2).toString(16).padStart(8, "0"));
  expect(rows).toEqual(READ_BY_A_READER);
});

it("draws nothing that is not a wallet address", () => {
  for (const bad of ["", "0x123", "https://example.com/0x00112233445566778899aabbccddeeff00", `0x${"g".repeat(40)}`]) expect(() => addressQr(bad)).toThrow("Not a wallet address");
});
