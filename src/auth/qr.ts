/**
 * Minimal, zero-dependency ISO/IEC 18004 QR Code matrix generator.
 * Byte mode, Error Correction Level L, Versions 1–15 (up to 520 UTF-8 bytes).
 */

type EcSpec = readonly [
  version: number,
  ecPerBlock: number,
  blocks1: number,
  data1: number,
  blocks2: number,
  data2: number,
];

// ISO/IEC 18004 Table 9 — Error Correction Level L, Versions 1..15.
const EC_L_SPECS: readonly EcSpec[] = [
  [1, 7, 1, 19, 0, 0],
  [2, 10, 1, 34, 0, 0],
  [3, 15, 1, 55, 0, 0],
  [4, 20, 1, 80, 0, 0],
  [5, 26, 1, 108, 0, 0],
  [6, 18, 2, 68, 0, 0],
  [7, 20, 2, 78, 0, 0],
  [8, 24, 2, 97, 0, 0],
  [9, 30, 2, 116, 0, 0],
  [10, 18, 2, 68, 2, 69],
  [11, 20, 4, 81, 0, 0],
  [12, 24, 2, 92, 2, 93],
  [13, 26, 4, 107, 0, 0],
  [14, 30, 3, 115, 1, 116],
  [15, 22, 5, 87, 1, 88],
];

const EC_L_FORMAT_BITS = 0b01;

function gfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsDivisor(degree: number): Uint8Array {
  const poly = new Uint8Array(degree);
  poly[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      poly[j] = gfMul(poly[j] ?? 0, root);
      if (j + 1 < degree) {
        poly[j] = (poly[j] ?? 0) ^ (poly[j + 1] ?? 0);
      }
    }
    root = gfMul(root, 0x02);
  }
  return poly;
}

function rsRemainder(data: Uint8Array, divisor: Uint8Array): Uint8Array {
  const rem = new Uint8Array(divisor.length);
  for (const b of data) {
    const factor = b ^ (rem[0] ?? 0);
    rem.copyWithin(0, 1);
    rem[rem.length - 1] = 0;
    for (let j = 0; j < divisor.length; j++) {
      rem[j] = (rem[j] ?? 0) ^ gfMul(divisor[j] ?? 0, factor);
    }
  }
  return rem;
}

function selectSpec(byteLength: number): EcSpec {
  for (const spec of EC_L_SPECS) {
    const [version, , b1, d1, b2, d2] = spec;
    const totalDataBytes = b1 * d1 + b2 * d2;
    const countBits = version <= 9 ? 8 : 16;
    const totalBitsNeeded = 4 + countBits + byteLength * 8;
    if (totalBitsNeeded <= totalDataBytes * 8) {
      return spec;
    }
  }
  throw new Error(`QR payload too large (${String(byteLength)} bytes; max 520 bytes).`);
}

function buildDataCodewords(bytes: Uint8Array, spec: EcSpec): Uint8Array {
  const [version, , b1, d1, b2, d2] = spec;
  const capacityBytes = b1 * d1 + b2 * d2;
  const capacityBits = capacityBytes * 8;

  const bits: number[] = [];
  const pushBits = (val: number, len: number): void => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator (0100) + character count + payload bytes.
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) {
    pushBits(b, 8);
  }

  // Terminator (up to 4 zero bits) + zero-pad to next byte boundary.
  pushBits(0, Math.min(4, capacityBits - bits.length));
  const mod8 = bits.length % 8;
  if (mod8 !== 0) {
    pushBits(0, 8 - mod8);
  }

  const out = new Uint8Array(capacityBytes);
  const usedBytes = bits.length / 8;
  for (let i = 0; i < usedBytes; i++) {
    let byte = 0;
    for (let j = 0; j < 8; j++) {
      byte = (byte << 1) | (bits[i * 8 + j] ?? 0);
    }
    out[i] = byte;
  }

  // Pad remaining capacity with alternating 0xEC, 0x11 codewords.
  for (let i = usedBytes, pad = 0xec; i < capacityBytes; i++, pad ^= 0xfd) {
    out[i] = pad;
  }

  return out;
}

function interleaveBlocks(data: Uint8Array, spec: EcSpec): Uint8Array {
  const [, ecPerBlock, b1, d1, b2, d2] = spec;
  const divisor = rsDivisor(ecPerBlock);
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];

  let offset = 0;
  const totalBlocks = b1 + b2;
  for (let i = 0; i < totalBlocks; i++) {
    const len = i < b1 ? d1 : d2;
    const slice = data.subarray(offset, offset + len);
    offset += len;
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, divisor));
  }

  const maxDataLen = b2 > 0 ? d2 : d1;
  const totalOut = data.length + totalBlocks * ecPerBlock;
  const out = new Uint8Array(totalOut);
  let pos = 0;

  for (let col = 0; col < maxDataLen; col++) {
    for (const block of dataBlocks) {
      if (col < block.length) {
        out[pos++] = block[col] ?? 0;
      }
    }
  }
  for (let col = 0; col < ecPerBlock; col++) {
    for (const block of ecBlocks) {
      out[pos++] = block[col] ?? 0;
    }
  }

  return out;
}

function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const last = version * 4 + 10;
  const step = Math.ceil((last - 6) / (count - 1) / 2) * 2;
  const coords: number[] = [6];
  for (let pos = last; coords.length < count; pos -= step) {
    coords.splice(1, 0, pos);
  }
  return coords;
}

function setCell(grid: boolean[][], row: number, col: number, val: boolean): void {
  const r = grid[row];
  if (r !== undefined && col >= 0 && col < r.length) {
    r[col] = val;
  }
}

function getCell(grid: boolean[][], row: number, col: number): boolean {
  return grid[row]?.[col] ?? false;
}

function writeFormatBits(modules: boolean[][], isFunc: boolean[][], mask: number): void {
  const size = modules.length;
  const data = (EC_L_FORMAT_BITS << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  const setFormat = (r: number, c: number, bitIdx: number): void => {
    setCell(isFunc, r, c, true);
    setCell(modules, r, c, ((bits >>> bitIdx) & 1) !== 0);
  };

  for (let i = 0; i <= 5; i++) setFormat(i, 8, i);
  setFormat(7, 8, 6);
  setFormat(8, 8, 7);
  setFormat(8, 7, 8);
  for (let i = 9; i < 15; i++) setFormat(8, 14 - i, i);

  for (let i = 0; i < 8; i++) setFormat(8, size - 1 - i, i);
  for (let i = 8; i < 15; i++) setFormat(size - 15 + i, 8, i);

  // Always-dark module at (size - 8, 8).
  setCell(isFunc, size - 8, 8, true);
  setCell(modules, size - 8, 8, true);
}

function writeVersionBits(modules: boolean[][], isFunc: boolean[][], version: number): void {
  if (version < 7) return;
  const size = modules.length;
  let rem = version;
  for (let i = 0; i < 12; i++) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  }
  const bits = (version << 12) | rem;

  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setCell(isFunc, a, b, true);
    setCell(modules, a, b, dark);
    setCell(isFunc, b, a, true);
    setCell(modules, b, a, dark);
  }
}

function drawFunctionPatterns(modules: boolean[][], isFunc: boolean[][], version: number): void {
  const size = modules.length;

  const drawFunc = (r: number, c: number, dark: boolean): void => {
    setCell(isFunc, r, c, true);
    setCell(modules, r, c, dark);
  };

  // Timing patterns
  for (let i = 0; i < size; i++) {
    drawFunc(6, i, i % 2 === 0);
    drawFunc(i, 6, i % 2 === 0);
  }

  // Three 7x7 finder patterns + 1-module white separators
  const finderCenters: ReadonlyArray<readonly [number, number]> = [
    [3, 3],
    [3, size - 4],
    [size - 4, 3],
  ];
  for (const [cy, cx] of finderCenters) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const r = cy + dy;
        const c = cx + dx;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const dist = Math.max(Math.abs(dy), Math.abs(dx));
        drawFunc(r, c, dist !== 2 && dist !== 4);
      }
    }
  }

  // 5x5 alignment patterns
  const align = alignmentPositions(version);
  const lastIdx = align.length - 1;
  for (let i = 0; i < align.length; i++) {
    for (let j = 0; j < align.length; j++) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === lastIdx) ||
        (i === lastIdx && j === 0)
      ) {
        continue;
      }
      const cy = align[i] ?? 0;
      const cx = align[j] ?? 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          drawFunc(cy + dy, cx + dx, Math.max(Math.abs(dy), Math.abs(dx)) !== 1);
        }
      }
    }
  }

  // Reserve format info (overwritten per mask) and write version info (V7+).
  writeFormatBits(modules, isFunc, 0);
  writeVersionBits(modules, isFunc, version);
}

function drawCodewords(
  modules: boolean[][],
  isFunc: boolean[][],
  codewords: Uint8Array
): void {
  const size = modules.length;
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let offset = 0; offset < 2; offset++) {
        const c = right - offset;
        if (!getCell(isFunc, r, c)) {
          let dark = false;
          if (bitIdx < totalBits) {
            const byte = codewords[bitIdx >>> 3] ?? 0;
            dark = ((byte >>> (7 - (bitIdx & 7))) & 1) !== 0;
            bitIdx++;
          }
          setCell(modules, r, c, dark);
        }
      }
    }
    upward = !upward;
  }
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function applyMask(modules: boolean[][], isFunc: boolean[][], mask: number): void {
  const size = modules.length;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!getCell(isFunc, r, c) && maskBit(mask, r, c)) {
        setCell(modules, r, c, !getCell(modules, r, c));
      }
    }
  }
}

function scoreLineRunsAndFinder(line: readonly boolean[]): number {
  let score = 0;
  let runColor = line[0] ?? false;
  let runLen = 1;

  for (let i = 1; i < line.length; i++) {
    const cur = line[i] ?? false;
    if (cur === runColor) {
      runLen++;
      if (runLen === 5) score += 3;
      else if (runLen > 5) score += 1;
    } else {
      runColor = cur;
      runLen = 1;
    }
  }

  // N3: 1:1:3:1:1 finder-like pattern with 4 light modules on either side (11 modules).
  for (let i = 0; i <= line.length - 11; i++) {
    const p1 =
      line[i] === true &&
      line[i + 1] === false &&
      line[i + 2] === true &&
      line[i + 3] === true &&
      line[i + 4] === true &&
      line[i + 5] === false &&
      line[i + 6] === true &&
      line[i + 7] === false &&
      line[i + 8] === false &&
      line[i + 9] === false &&
      line[i + 10] === false;

    const p2 =
      line[i] === false &&
      line[i + 1] === false &&
      line[i + 2] === false &&
      line[i + 3] === false &&
      line[i + 4] === true &&
      line[i + 5] === false &&
      line[i + 6] === true &&
      line[i + 7] === true &&
      line[i + 8] === true &&
      line[i + 9] === false &&
      line[i + 10] === true;

    if (p1 || p2) score += 40;
  }

  return score;
}

function penaltyScore(modules: boolean[][]): number {
  const size = modules.length;
  let score = 0;
  let darkCount = 0;

  // N1 + N3 across rows and columns
  for (let r = 0; r < size; r++) {
    const row = modules[r];
    if (row) {
      score += scoreLineRunsAndFinder(row);
      for (const cell of row) {
        if (cell) darkCount++;
      }
    }
  }
  const colBuf = new Array<boolean>(size);
  for (let c = 0; c < size; c++) {
    for (let r = 0; r < size; r++) {
      colBuf[r] = getCell(modules, r, c);
    }
    score += scoreLineRunsAndFinder(colBuf);
  }

  // N2: 2x2 same-color blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const color = getCell(modules, r, c);
      if (
        color === getCell(modules, r, c + 1) &&
        color === getCell(modules, r + 1, c) &&
        color === getCell(modules, r + 1, c + 1)
      ) {
        score += 3;
      }
    }
  }

  // N4: dark module balance deviation from 50%
  const total = size * size;
  const k = Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1;
  score += Math.max(0, k) * 10;
  return score;
}

/**
 * Encodes UTF-8 `text` into a boolean QR matrix (`true` = dark module).
 */
export function encodeQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = selectSpec(bytes.length);
  const version = spec[0];
  const size = version * 4 + 17;

  const data = buildDataCodewords(bytes, spec);
  const codewords = interleaveBlocks(data, spec);

  const modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const isFunc = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));

  drawFunctionPatterns(modules, isFunc, version);
  drawCodewords(modules, isFunc, codewords);

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let mask = 0; mask < 8; mask++) {
    applyMask(modules, isFunc, mask);
    writeFormatBits(modules, isFunc, mask);
    const s = penaltyScore(modules);
    if (s < bestScore) {
      bestScore = s;
      bestMask = mask;
    }
    applyMask(modules, isFunc, mask); // XOR is self-inverting
  }

  applyMask(modules, isFunc, bestMask);
  writeFormatBits(modules, isFunc, bestMask);
  return modules;
}
