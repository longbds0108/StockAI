/**
 * A QR code for a wallet address, drawn here: no library, and no outside service learns the address.
 * One fixed size is enough: version 3, error correction M, holds exactly the 42 characters of an address.
 */
const SIZE = 29;
const DATA = 44;
const CHECK = 26;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

const EXP: number[] = [];
const LOG: number[] = [];
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x = x & 0x80 ? (x << 1) ^ 0x11d : x << 1;
}
const times = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[(LOG[a]! + LOG[b]!) % 255]!);

/** Reed-Solomon check words: the remainder of the data divided by (x-1)(x-2)(x-4)… */
function checkWords(data: number[]): number[] {
  let divisor = [1];
  for (let i = 0; i < CHECK; i++) divisor = [...divisor, 0].map((c, k) => c ^ times(divisor[k - 1] ?? 0, EXP[i]!));
  const rest = [...data, ...Array<number>(CHECK).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const lead = rest[i]!;
    divisor.forEach((c, k) => (rest[i + k]! ^= times(c, lead)));
  }
  return rest.slice(data.length);
}

/** Rows of dark (true) and light modules, without the quiet border. */
export function addressQr(address: string): boolean[][] {
  if (!ADDRESS.test(address)) throw new Error("Not a wallet address");
  // byte mode (0100), the length in 8 bits, the characters, and the end mark (0000): 44 words, nothing left to pad
  const bits = ["0100", address.length.toString(2).padStart(8, "0"), ...Array.from(address, (c) => c.charCodeAt(0).toString(2).padStart(8, "0")), "0000"].join("");
  const data = Array.from({ length: DATA }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2));
  const stream = [...data, ...checkWords(data)].map((w) => w.toString(2).padStart(8, "0")).join("");

  const grid: (boolean | null)[][] = Array.from({ length: SIZE }, () => Array<boolean | null>(SIZE).fill(null));
  const set = (r: number, c: number, dark: boolean) => {
    if (r >= 0 && c >= 0 && r < SIZE && c < SIZE) grid[r]![c] = dark;
  };
  // the three corner squares with their light edge
  for (const [r0, c0] of [[3, 3], [3, SIZE - 4], [SIZE - 4, 3]] as const)
    for (let r = -4; r <= 4; r++) for (let c = -4; c <= 4; c++) set(r0 + r, c0 + c, [0, 1, 3].includes(Math.max(Math.abs(r), Math.abs(c))));
  for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(22 + r, 22 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  for (let i = 8; i < SIZE - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // how to read it: correction M (00), mask 0 (000). With its check bits that is always 101010000010010
  const format = "101010000010010";
  for (let i = 0; i < 15; i++) {
    const dark = format[i] === "1";
    // once around the top left corner, once split over the other two
    if (i < 8) set(8, i < 6 ? i : i + 1, dark);
    else set(i === 8 ? 7 : 14 - i, 8, dark);
    if (i < 7) set(SIZE - 1 - i, 8, dark);
    else set(8, SIZE - 15 + i, dark);
  }
  set(SIZE - 8, 8, true);

  // the words, two columns at a time from the right, up and down in turn; mask 0 turns every second module over
  let n = 0;
  for (let right = SIZE - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--; // the timing column
    for (let i = 0; i < SIZE; i++) {
      const r = up ? SIZE - 1 - i : i;
      for (const c of [right, right - 1]) if (grid[r]![c] === null) grid[r]![c] = (stream[n++] === "1") !== ((r + c) % 2 === 0);
    }
  }
  return grid as boolean[][];
}
