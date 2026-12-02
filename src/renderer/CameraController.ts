import type { Container } from 'pixi.js';
import type { CameraScale } from '@/core/types';
import { clamp } from './isoMath';

export interface CameraTransform {
  x: number;
  y: number;
  zoom: number;
}

export interface CameraBounds {
  minZoom: number;
  maxZoom: number;
}

const DEFAULT_BOUNDS: Record<CameraScale, CameraBounds> = {
  campus: { minZoom: 0.35, maxZoom: 2.4 },
  hall: { minZoom: 0.45, maxZoom: 2.8 },
};

/**
 * Manages smooth panning, cursor-anchored wheel zooming, focus tweening,
 * and independent saved viewpoints per scale / hallId.
 */
export class CameraController {
  private current: CameraTransform = { x: 0, y: 0, zoom: 1 };
  private target: CameraTransform = { x: 0, y: 0, zoom: 1 };
  private savedViews = new Map<string, CameraTransform>();
  private activeKey: string | null = null;
  private activeScale: CameraScale = 'campus';
  private viewportW = 1280;
  private viewportH = 720;
  private isDragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragMovedPx = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;

  /** Tracks continuous zoom pressure at thresholds for optional dual-scale hints */
  private zoomThresholdHint: 'enter_hall' | 'exit_hall' | null = null;

  public setViewport(width: number, height: number): void {
    const prevW = this.viewportW;
    const prevH = this.viewportH;
    this.viewportW = Math.max(1, width);
    this.viewportH = Math.max(1, height);

    if (prevW > 0 && prevH > 0) {
      const dx = (this.viewportW - prevW) * 0.5;
      const dy = (this.viewportH - prevH) * 0.5;
      this.current.x += dx;
      this.current.y += dy;
      this.target.x += dx;
      this.target.y += dy;
    }
  }

  public getViewport(): { width: number; height: number } {
    return { width: this.viewportW, height: this.viewportH };
  }

  public getTransform(): Readonly<CameraTransform> {
    return this.current;
  }

  public getZoomThresholdHint(): 'enter_hall' | 'exit_hall' | null {
    return this.zoomThresholdHint;
  }

  /**
   * Clears all saved viewpoints (e.g., when switching to a new site or loading a new game).
   */
  public resetSavedViews(): void {
    this.savedViews.clear();
    this.activeKey = null;
  }

  /**
   * Switches active camera context ('campus' or 'hall:<hallId>').
   * Saves previous transform and restores saved transform or centers on defaultWorldPos.
   */
  public switchContext(
    scale: CameraScale,
    hallId: string | null,
    defaultCenterWorldX: number,
    defaultCenterWorldY: number,
    defaultZoom?: number,
  ): void {
    const nextKey = scale === 'hall' && hallId ? `hall:${hallId}` : 'campus';

    // Save current context only if already initialized and actually switching keys
    if (this.activeKey !== null && this.activeKey !== nextKey) {
      this.savedViews.set(this.activeKey, { ...this.target });
    }

    this.activeKey = nextKey;
    this.activeScale = scale;
    this.zoomThresholdHint = null;

    const saved = this.savedViews.get(nextKey);
    if (saved) {
      this.current = { ...saved };
      this.target = { ...saved };
    } else {
      const z = defaultZoom ?? (scale === 'campus' ? 0.92 : 1.05);
      const tx = this.viewportW * 0.5 - defaultCenterWorldX * z;
      const ty = this.viewportH * 0.5 - defaultCenterWorldY * z;
      this.current = { x: tx, y: ty, zoom: z };
      this.target = { x: tx, y: ty, zoom: z };
      this.savedViews.set(nextKey, { ...this.target });
    }
  }

  /**
   * Resets the current context's camera to center on (worldX, worldY) immediately or smoothly.
   */
  public centerOn(worldX: number, worldY: number, zoom?: number, immediate = false): void {
    const bounds = DEFAULT_BOUNDS[this.activeScale];
    const z = clamp(zoom ?? this.target.zoom, bounds.minZoom, bounds.maxZoom);
    const tx = this.viewportW * 0.5 - worldX * z;
    const ty = this.viewportH * 0.5 - worldY * z;
    this.target = { x: tx, y: ty, zoom: z };
    if (immediate) {
      this.current = { ...this.target };
    }
    if (this.activeKey !== null) {
      this.savedViews.set(this.activeKey, { ...this.target });
    }
  }

  /**
   * Smoothly animates camera to focus a world coordinate.
   */
  public focusOn(worldX: number, worldY: number, targetZoom?: number): void {
    const bounds = DEFAULT_BOUNDS[this.activeScale];
    const z = clamp(
      targetZoom ?? Math.max(this.target.zoom, this.activeScale === 'campus' ? 1.15 : 1.25),
      bounds.minZoom,
      bounds.maxZoom,
    );
    this.target = {
      x: this.viewportW * 0.5 - worldX * z,
      y: this.viewportH * 0.5 - worldY * z,
      zoom: z,
    };
  }

  public startDrag(screenX: number, screenY: number): void {
    this.isDragging = true;
    this.dragStartX = screenX;
    this.dragStartY = screenY;
    this.lastPointerX = screenX;
    this.lastPointerY = screenY;
    this.dragMovedPx = 0;
  }

  public moveDrag(screenX: number, screenY: number): void {
    if (!this.isDragging) return;
    const dx = screenX - this.lastPointerX;
    const dy = screenY - this.lastPointerY;
    this.lastPointerX = screenX;
    this.lastPointerY = screenY;
    this.dragMovedPx = Math.max(
      this.dragMovedPx,
      Math.hypot(screenX - this.dragStartX, screenY - this.dragStartY),
    );
    this.target.x += dx;
    this.target.y += dy;
    this.current.x += dx;
    this.current.y += dy;
  }

  /**
   * Ends drag and returns whether pointer moved enough to count as a drag (not a click).
   */
  public endDrag(): boolean {
    const wasDrag = this.isDragging && this.dragMovedPx > 6;
    this.isDragging = false;
    this.dragMovedPx = 0;
    return wasDrag;
  }

  public getIsDragging(): boolean {
    return this.isDragging;
  }

  /**
   * Zooms smoothly toward the cursor position (screenX, screenY).
   */
  public zoomAt(screenX: number, screenY: number, deltaY: number): void {
    const bounds = DEFAULT_BOUNDS[this.activeScale];
    const zoomFactor = deltaY < 0 ? 1.13 : 1 / 1.13;
    const rawZoom = this.target.zoom * zoomFactor;
    const nextZoom = clamp(rawZoom, bounds.minZoom, bounds.maxZoom);

    // Update subtle dual-scale hint when user hits zoom boundaries
    if (this.activeScale === 'campus' && rawZoom >= bounds.maxZoom * 0.96) {
      this.zoomThresholdHint = 'enter_hall';
    } else if (this.activeScale === 'hall' && rawZoom <= bounds.minZoom * 1.05) {
      this.zoomThresholdHint = 'exit_hall';
    } else {
      this.zoomThresholdHint = null;
    }

    const worldBeforeX = (screenX - this.target.x) / this.target.zoom;
    const worldBeforeY = (screenY - this.target.y) / this.target.zoom;

    this.target.zoom = nextZoom;
    this.target.x = screenX - worldBeforeX * nextZoom;
    this.target.y = screenY - worldBeforeY * nextZoom;
  }

  public zoomByStep(factor: number): void {
    this.zoomAt(this.viewportW * 0.5, this.viewportH * 0.5, factor > 1 ? -100 : 100);
  }

  /**
   * Converts screen/canvas pixels to world container coordinates.
   */
  public screenToWorld(screenX: number, screenY: number): { x: number; y: number } {
    return {
      x: (screenX - this.current.x) / this.current.zoom,
      y: (screenY - this.current.y) / this.current.zoom,
    };
  }

  /**
   * Converts world container coordinates to screen/canvas pixels.
   */
  public worldToScreen(worldX: number, worldY: number): { x: number; y: number } {
    return {
      x: worldX * this.current.zoom + this.current.x,
      y: worldY * this.current.zoom + this.current.y,
    };
  }

  /**
   * Advances smooth spring/lerp interpolation and applies transform to Pixi world container.
   */
  public update(dtSec: number, worldContainer: Container): void {
    const t = 1 - Math.exp(-Math.min(0.1, dtSec) * 14);
    this.current.x += (this.target.x - this.current.x) * t;
    this.current.y += (this.target.y - this.current.y) * t;
    this.current.zoom += (this.target.zoom - this.current.zoom) * t;

    if (Math.abs(this.target.x - this.current.x) < 0.05) this.current.x = this.target.x;
    if (Math.abs(this.target.y - this.current.y) < 0.05) this.current.y = this.target.y;
    if (Math.abs(this.target.zoom - this.current.zoom) < 0.0005) {
      this.current.zoom = this.target.zoom;
    }

    worldContainer.position.set(this.current.x, this.current.y);
    worldContainer.scale.set(this.current.zoom);
  }
}
