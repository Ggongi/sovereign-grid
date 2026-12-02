import type {
  BusGroup,
  CameraScale,
  ContainmentEdge,
  HallLayer,
  HallTileKind,
  OverlayMode,
  SimulationState,
} from '@/core/types';

export interface PlacementGhost {
  scale: CameraScale;
  catalogId: string;
  kind?: HallTileKind;
  width: number;
  height: number;
  busGroup: BusGroup;
  rotation: 0 | 90 | 180 | 270;
  containmentMode?: boolean;
}

export interface SelectedTarget {
  scale: CameraScale;
  entityId: string;
  hallId?: string;
}

export interface FocusRequest {
  scale: CameraScale;
  hallId?: string;
  x: number;
  y: number;
  seq: number;
}

export interface GameCanvasProps {
  state: SimulationState;
  cameraScale: CameraScale;
  activeHallId: string | null;
  hallLayer: HallLayer;
  overlayMode: OverlayMode;
  placementGhost: PlacementGhost | null;
  selectedTarget: SelectedTarget | null;
  focusRequest?: FocusRequest | null;
  onSelectTarget: (target: SelectedTarget | null) => void;
  onEnterHall: (hallId: string) => void;
  onExitHall: () => void;
  onPlaceAt: (scale: CameraScale, x: number, y: number, hallId?: string) => void;
  onToggleContainmentEdge?: (
    hallId: string,
    x: number,
    y: number,
    edge: ContainmentEdge,
  ) => void;
}
