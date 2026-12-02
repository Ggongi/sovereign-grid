import type { Graphics } from 'pixi.js';
import type { ContainmentEdge } from '@/core/types';

// ============================================================================
// 2:1 Isometric Projection Constants
// ============================================================================

export const CAMPUS_TILE_W = 54;
export const CAMPUS_TILE_H = 27;

export const HALL_TILE_W = 64;
export const HALL_TILE_H = 32;

export interface IsoPoint {
  x: number;
  y: number;
}

export interface IsoBoxColors {
  top: number;
  left: number;
  right: number;
  stroke?: number;
  strokeAlpha?: number;
  alpha?: number;
}

/**
 * Projects continuous grid coordinates (gx, gy) to 2:1 isometric world pixels.
 * Tile (0, 0) has its north vertex at (0, 0).
 */
export function gridToIso(
  gx: number,
  gy: number,
  tileW: number,
  tileH: number,
): IsoPoint {
  return {
    x: (gx - gy) * (tileW * 0.5),
    y: (gx + gy) * (tileH * 0.5),
  };
}

/**
 * Inverse projection: converts isometric world pixels back to continuous grid coords.
 */
export function isoToGrid(
  ix: number,
  iy: number,
  tileW: number,
  tileH: number,
): IsoPoint {
  const halfW = tileW * 0.5;
  const halfH = tileH * 0.5;
  const gx = (ix / halfW + iy / halfH) * 0.5;
  const gy = (iy / halfH - ix / halfW) * 0.5;
  return { x: gx, y: gy };
}

/**
 * Inverse projection to integer tile coordinates.
 */
export function isoToTile(
  ix: number,
  iy: number,
  tileW: number,
  tileH: number,
): { x: number; y: number; fracX: number; fracY: number } {
  const { x: gx, y: gy } = isoToGrid(ix, iy, tileW, tileH);
  const tx = Math.floor(gx);
  const ty = Math.floor(gy);
  return {
    x: tx,
    y: ty,
    fracX: gx - tx,
    fracY: gy - ty,
  };
}

/**
 * Returns the 4 isometric vertices of a rectangular footprint [x..x+w, y..y+h]:
 * n = (x, y), e = (x+w, y), s = (x+w, y+h), w = (x, y+h)
 */
export function getFootprintIsoCorners(
  x: number,
  y: number,
  width: number,
  height: number,
  tileW: number,
  tileH: number,
): { n: IsoPoint; e: IsoPoint; s: IsoPoint; w: IsoPoint } {
  return {
    n: gridToIso(x, y, tileW, tileH),
    e: gridToIso(x + width, y, tileW, tileH),
    s: gridToIso(x + width, y + height, tileW, tileH),
    w: gridToIso(x, y + height, tileW, tileH),
  };
}

/**
 * Returns the isometric center of a rectangular footprint.
 */
export function getFootprintCenterIso(
  x: number,
  y: number,
  width: number,
  height: number,
  tileW: number,
  tileH: number,
): IsoPoint {
  return gridToIso(x + width * 0.5, y + height * 0.5, tileW, tileH);
}

/**
 * Determines which edge (N/E/S/W) of a tile is closest to fractional tile coords (0..1, 0..1).
 * N: y=0, S: y=1, W: x=0, E: x=1
 */
export function pickContainmentEdge(fracX: number, fracY: number): ContainmentEdge {
  const dN = fracY;
  const dS = 1 - fracY;
  const dW = fracX;
  const dE = 1 - fracX;
  const min = Math.min(dN, dS, dW, dE);
  if (min === dN) return 'N';
  if (min === dE) return 'E';
  if (min === dS) return 'S';
  return 'W';
}

/**
 * Returns the two isometric endpoints of a tile's N, E, S, or W edge.
 */
export function getTileEdgeSegment(
  x: number,
  y: number,
  edge: ContainmentEdge,
  tileW: number,
  tileH: number,
): [IsoPoint, IsoPoint] {
  const c = getFootprintIsoCorners(x, y, 1, 1, tileW, tileH);
  switch (edge) {
    case 'N':
      return [c.n, c.e];
    case 'E':
      return [c.e, c.s];
    case 'S':
      return [c.s, c.w];
    case 'W':
      return [c.w, c.n];
  }
}

// ============================================================================
// Procedural PixiJS v8 Isometric Primitives
// ============================================================================

/**
 * Draws a flat isometric diamond footprint.
 */
export function drawIsoDiamond(
  g: Graphics,
  x: number,
  y: number,
  width: number,
  height: number,
  tileW: number,
  tileH: number,
  fillColor: number,
  fillAlpha = 1,
  strokeColor?: number,
  strokeAlpha = 0.6,
  strokeWidth = 1,
): void {
  const { n, e, s, w } = getFootprintIsoCorners(x, y, width, height, tileW, tileH);
  g.poly([n.x, n.y, e.x, e.y, s.x, s.y, w.x, w.y]);
  if (fillAlpha > 0) {
    g.fill({ color: fillColor, alpha: fillAlpha });
  }
  if (strokeColor !== undefined && strokeAlpha > 0 && strokeWidth > 0) {
    g.stroke({ width: strokeWidth, color: strokeColor, alpha: strokeAlpha });
  }
}

/**
 * Draws a 3D-extruded isometric prism with crisp top, left (SW), and right (SE) shading.
 * `baseElevation` allows stacking boxes cleanly on rooftops!
 */
export function drawIsoBox(
  g: Graphics,
  x: number,
  y: number,
  width: number,
  height: number,
  elevation: number,
  tileW: number,
  tileH: number,
  colors: IsoBoxColors,
  baseElevation = 0,
): { n: IsoPoint; e: IsoPoint; s: IsoPoint; w: IsoPoint; topN: IsoPoint; topE: IsoPoint; topS: IsoPoint; topW: IsoPoint } {
  const { n, e, s, w } = getFootprintIsoCorners(x, y, width, height, tileW, tileH);
  const alpha = colors.alpha ?? 1;
  const by = -baseElevation;
  const ty = -(baseElevation + elevation);

  const bn = { x: n.x, y: n.y + by };
  const be = { x: e.x, y: e.y + by };
  const bs = { x: s.x, y: s.y + by };
  const bw = { x: w.x, y: w.y + by };

  const topN = { x: n.x, y: n.y + ty };
  const topE = { x: e.x, y: e.y + ty };
  const topS = { x: s.x, y: s.y + ty };
  const topW = { x: w.x, y: w.y + ty };

  // Left (SW) face: bw -> bs -> topS -> topW
  if (elevation > 0) {
    g.poly([bw.x, bw.y, bs.x, bs.y, topS.x, topS.y, topW.x, topW.y]).fill({
      color: colors.left,
      alpha,
    });

    // Subtle upper-wall sunlit gradient band on Left (SW) face
    const midLeftY = elevation * 0.45;
    g.poly([
      bw.x,
      topW.y + midLeftY,
      bs.x,
      topS.y + midLeftY,
      topS.x,
      topS.y,
      topW.x,
      topW.y,
    ]).fill({
      color: lerpColor(colors.left, 0xffffff, 0.08),
      alpha: alpha * 0.55,
    });

    // Right (SE) face: bs -> be -> topE -> topS
    g.poly([bs.x, bs.y, be.x, be.y, topE.x, topE.y, topS.x, topS.y]).fill({
      color: colors.right,
      alpha,
    });

    // Subtle base ambient occlusion seam along ground contact
    g.moveTo(bw.x, bw.y)
      .lineTo(bs.x, bs.y)
      .lineTo(be.x, be.y)
      .stroke({ width: 1.8, color: 0x020617, alpha: 0.45 * alpha });
  }

  // Top face: topN -> topE -> topS -> topW
  g.poly([topN.x, topN.y, topE.x, topE.y, topS.x, topS.y, topW.x, topW.y]).fill({
    color: colors.top,
    alpha,
  });

  // Crisp architectural specular rim highlight on sunlit upper edges (topW -> topN -> topE)
  if (elevation >= 4) {
    g.moveTo(topW.x, topW.y)
      .lineTo(topN.x, topN.y)
      .lineTo(topE.x, topE.y)
      .stroke({
        width: 1.2,
        color: lerpColor(colors.top, 0xffffff, 0.38),
        alpha: 0.55 * alpha,
      });
  }

  if (colors.stroke !== undefined) {
    const sAlpha = colors.strokeAlpha ?? 0.55;
    g.poly([topN.x, topN.y, topE.x, topE.y, topS.x, topS.y, topW.x, topW.y]).stroke({
      width: 1,
      color: colors.stroke,
      alpha: sAlpha,
    });
    if (elevation > 0) {
      g.moveTo(topW.x, topW.y)
        .lineTo(bw.x, bw.y)
        .lineTo(bs.x, bs.y)
        .lineTo(be.x, be.y)
        .lineTo(topE.x, topE.y)
        .moveTo(topS.x, topS.y)
        .lineTo(bs.x, bs.y)
        .stroke({ width: 1, color: colors.stroke, alpha: sAlpha * 0.8 });
    }
  }

  return { n: bn, e: be, s: bs, w: bw, topN, topE, topS, topW };
}

/**
 * Draws an isometric vertical cylinder (for cooling towers, SMR domes, fuel tanks, etc.).
 */
export function drawIsoCylinder(
  g: Graphics,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  height: number,
  topColor: number,
  bodyLeftColor: number,
  bodyRightColor: number,
  strokeColor?: number,
  alpha = 1,
): void {
  // Ground AO rim
  g.ellipse(cx + 2, cy + 1.5, rx * 1.08, ry * 1.08).fill({ color: 0x020617, alpha: 0.3 * alpha });

  // Base shadow ellipse
  g.ellipse(cx, cy, rx, ry).fill({ color: bodyRightColor, alpha });

  // Cylinder body split left/right for industrial shading
  g.rect(cx - rx, cy - height, rx, height).fill({ color: bodyLeftColor, alpha });
  g.rect(cx, cy - height, rx, height).fill({ color: bodyRightColor, alpha });

  // Vertical metallic specular sheen stripe
  g.rect(cx - rx * 0.55, cy - height, rx * 0.28, height).fill({
    color: lerpColor(bodyLeftColor, 0xffffff, 0.25),
    alpha: 0.35 * alpha,
  });

  // Rounded bottom rim
  g.ellipse(cx, cy, rx, ry).fill({ color: bodyLeftColor, alpha: alpha * 0.45 });

  // Top ellipse with rim highlight
  g.ellipse(cx, cy - height, rx, ry).fill({ color: topColor, alpha });
  g.ellipse(cx, cy - height, rx * 0.72, ry * 0.72).fill({
    color: lerpColor(topColor, 0xffffff, 0.14),
    alpha: 0.4 * alpha,
  });
  if (strokeColor !== undefined) {
    g.ellipse(cx, cy - height, rx, ry).stroke({ width: 1.1, color: strokeColor, alpha: 0.65 });
  }
}

/**
 * Draws a two-pass soft isometric drop shadow slightly shifted south-east.
 */
export function drawIsoShadow(
  g: Graphics,
  x: number,
  y: number,
  width: number,
  height: number,
  tileW: number,
  tileH: number,
  offsetPx = 4,
  alpha = 0.28,
): void {
  const { n, e, s, w } = getFootprintIsoCorners(x, y, width, height, tileW, tileH);
  // Soft outer penumbra
  const ox2 = offsetPx * 1.75;
  const oy2 = offsetPx * 0.9;
  g.poly([
    n.x + ox2,
    n.y + oy2,
    e.x + ox2,
    e.y + oy2,
    s.x + ox2,
    s.y + oy2,
    w.x + ox2,
    w.y + oy2,
  ]).fill({ color: 0x020617, alpha: alpha * 0.45 });

  // Tighter dark umbra core
  g.poly([
    n.x + offsetPx,
    n.y + offsetPx * 0.5,
    e.x + offsetPx,
    e.y + offsetPx * 0.5,
    s.x + offsetPx,
    s.y + offsetPx * 0.5,
    w.x + offsetPx,
    w.y + offsetPx * 0.5,
  ]).fill({ color: 0x020617, alpha });
}

// ============================================================================
// Color Interpolation & Engineering Scales
// ============================================================================

export function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

export function lerpColor(c1: number, c2: number, tRaw: number): number {
  const t = clamp(tRaw, 0, 1);
  const r1 = (c1 >> 16) & 0xff;
  const g1 = (c1 >> 8) & 0xff;
  const b1 = c1 & 0xff;
  const r2 = (c2 >> 16) & 0xff;
  const g2 = (c2 >> 8) & 0xff;
  const b2 = c2 & 0xff;
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const b = Math.round(b1 + (b2 - b1) * t);
  return (r << 16) | (g << 8) | b;
}

/**
 * F1 Thermal color scale matching 05_UIUX §4:
 * 15°C Blue -> 24°C Green -> 32°C Yellow -> 45°C+ Red
 */
export function tempToThermalColor(tempC: number): number {
  if (tempC <= 15) return 0x2563eb;
  if (tempC <= 24) return lerpColor(0x2563eb, 0x22c55e, (tempC - 15) / 9);
  if (tempC <= 32) return lerpColor(0x22c55e, 0xeab308, (tempC - 24) / 8);
  if (tempC <= 45) return lerpColor(0xeab308, 0xef4444, (tempC - 32) / 13);
  return lerpColor(0xef4444, 0xf43f5e, (tempC - 45) / 15);
}

/**
 * F3 Water / Coolant color scale matching 05_UIUX §4:
 * Supply 12–30°C Blue/Cyan -> Return 40–55°C Magenta/Red
 */
export function coolantTempToColor(tempC: number): number {
  if (tempC <= 16) return 0x0ea5e9;
  if (tempC <= 30) return lerpColor(0x0ea5e9, 0x38bdf8, (tempC - 16) / 14);
  if (tempC <= 40) return lerpColor(0x38bdf8, 0xc026d3, (tempC - 30) / 10);
  return lerpColor(0xc026d3, 0xef4444, (tempC - 40) / 15);
}

/**
 * F7 Profit color scale matching 05_UIUX §4:
 * -1 (red loss) -> 0 (neutral slate gray) -> +1 (deep emerald profit)
 */
export function profitToColor(score: number): number {
  if (score >= 0) {
    return lerpColor(0x64748b, 0x10b981, clamp(score, 0, 1));
  }
  return lerpColor(0x64748b, 0xef4444, clamp(-score, 0, 1));
}
