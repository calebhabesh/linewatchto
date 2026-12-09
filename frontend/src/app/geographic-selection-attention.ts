/**
 * Pure selection-attention controller for the geographic map.
 * Implements the system-map attention cadence:
 * - 2s intro: it eases in from nothing, flashes three times (peaks at
 *   0.5s, 1.1s and 1.7s) at a constant width, and the last flash settles to
 *   the resting highlight
 * - Then it rests: still, so the map draws no more frames until something
 *   changes (an endless breathe redrew the whole map on every display frame;
 *   docs/map-renderer-parity.md rule 6)
 * - Straight to rest for a selection already introduced on the System Map
 *   (a view switch)
 * - Nothing drawn during the selection's camera flight: the flash fades in once
 *   the camera lands (docs/map-renderer-parity.md rule 15)
 * - Static legible halo in fallback modes
 * - Keeps its cadence through user pans and zooms, so a gesture never restarts it
 * - Cancellable on unmount, selection change, or style reload
 * - Rebuilds zero GeoJSON per frame (drives only paint properties)
 */

export type SelectionAttentionState =
  | "idle"
  | "camera-flight"
  | "intro"
  | "rest"
  | "static-fallback";

export interface SelectionAttentionFrame {
  opacity: number;
  widthMultiplier: number;
  state: SelectionAttentionState;
  active: boolean;
}

interface SelectionAttentionRequest {
  id: string;
  kind?: string;
  generation: number;
  hasCameraFlight?: boolean;
  /** Linked planned/current hop: keep the running cadence, through any flight, instead of replaying the intro. */
  continueAttention?: boolean;
  /** The rider has already seen its intro, on the System Map they switched from. */
  introduced?: boolean;
}

export const ATTENTION_INTRO_DURATION_MS = 2000;

export const ATTENTION_TROUGH_OPACITY = 0.40;
export const ATTENTION_PEAK_OPACITY = 1.0;

// The band keeps its width while flashing, as on the System Maps: only
// brightness changes, so the selection never looks like it grows.
const ATTENTION_TROUGH_WIDTH_MULTIPLIER = 1.0;

/** The still highlight after the intro, and in fallback modes. */
export const ATTENTION_STATIC_OPACITY = 0.90;
export const ATTENTION_FLIGHT_OPACITY = 0;
export const ATTENTION_STATIC_WIDTH_MULTIPLIER = 1.0;

/**
 * The intro's keyframes after its start, which is nothing (the System Map's
 * map-selection-path-intro): three full flashes at a constant width, ending
 * on the resting highlight.
 */
const ATTENTION_INTRO_KEYFRAMES = [
  { at: 500, opacity: ATTENTION_PEAK_OPACITY, width: ATTENTION_TROUGH_WIDTH_MULTIPLIER },
  { at: 800, opacity: ATTENTION_TROUGH_OPACITY, width: ATTENTION_TROUGH_WIDTH_MULTIPLIER },
  { at: 1100, opacity: ATTENTION_PEAK_OPACITY, width: ATTENTION_TROUGH_WIDTH_MULTIPLIER },
  { at: 1400, opacity: ATTENTION_TROUGH_OPACITY, width: ATTENTION_TROUGH_WIDTH_MULTIPLIER },
  { at: 1700, opacity: ATTENTION_PEAK_OPACITY, width: ATTENTION_TROUGH_WIDTH_MULTIPLIER },
  { at: ATTENTION_INTRO_DURATION_MS, opacity: ATTENTION_STATIC_OPACITY, width: ATTENTION_STATIC_WIDTH_MULTIPLIER },
] as const;

/** Every step eases in and out, so the first flash starts gently. */
const easeInOut = (t: number) => 0.5 - 0.5 * Math.cos(t * Math.PI);

/** Opacity and width `elapsed` ms into the intro. */
export function attentionIntroValues(elapsed: number): { opacity: number; width: number } {
  let from = { at: 0, opacity: 0, width: ATTENTION_TROUGH_WIDTH_MULTIPLIER };
  for (const to of ATTENTION_INTRO_KEYFRAMES) {
    if (elapsed < to.at) {
      const progress = (elapsed - from.at) / (to.at - from.at);
      const eased = easeInOut(progress);
      return {
        opacity: from.opacity + (to.opacity - from.opacity) * eased,
        width: from.width + (to.width - from.width) * eased,
      };
    }
    from = to;
  }
  return { opacity: from.opacity, width: from.width };
}

export class GeographicSelectionAttention {
  private state: SelectionAttentionState = "idle";
  private currentSelectionId: string | null = null;
  private currentGeneration = 0;
  private startTime = 0;

  public getState(): SelectionAttentionState {
    return this.state;
  }

  public getGeneration(): number {
    return this.currentGeneration;
  }

  public getSelectionId(): string | null {
    return this.currentSelectionId;
  }

  /**
   * Request attention for a selection.
   * If staticFallback is true (reduced-motion, motion-paused, hidden document, mobile performance),
   * sets static fallback without starting an animation loop.
   */
  public requestAttention(
    request: SelectionAttentionRequest | null,
    staticFallback: boolean,
    now: number = typeof performance !== "undefined" ? performance.now() : 0,
  ): SelectionAttentionFrame {
    if (!request || !request.id) {
      this.reset();
      return this.computeFrame(now);
    }

    const isNewRequest = request.generation !== this.currentGeneration;
    const isDifferentId = request.id !== this.currentSelectionId;

    if (!isNewRequest && !isDifferentId && this.state !== "idle") {
      // Same generation and same ID (e.g. passive poll update): preserve existing state
      if (staticFallback && this.state !== "static-fallback") {
        this.state = "static-fallback";
      } else if (!staticFallback && this.state === "static-fallback") {
        // Fallback cleared while still selected: rest, with no intro.
        this.state = "rest";
      }
      return this.computeFrame(now);
    }

    if (request.continueAttention && !staticFallback
      && (this.state === "intro" || this.state === "rest")) {
      this.currentSelectionId = request.id;
      this.currentGeneration = request.generation;
      return this.computeFrame(now);
    }

    this.currentSelectionId = request.id;
    this.currentGeneration = request.generation;

    if (staticFallback) {
      this.state = "static-fallback";
      return this.computeFrame(now);
    }

    if (request.introduced) {
      this.state = "rest";
      return this.computeFrame(now);
    }

    if (request.hasCameraFlight) {
      this.state = "camera-flight";
      return this.computeFrame(now);
    }

    this.state = "intro";
    this.startTime = now;
    return this.computeFrame(now);
  }

  /**
   * Called when camera flight finishes on moveend.
   * If generation matches and currently waiting for flight, starts the intro animation.
   */
  public onCameraFlightEnd(
    flightGeneration: number,
    now: number = typeof performance !== "undefined" ? performance.now() : 0,
  ): SelectionAttentionFrame {
    if (this.state === "camera-flight" && flightGeneration === this.currentGeneration) {
      this.state = "intro";
      this.startTime = now;
    }
    return this.computeFrame(now);
  }

  /**
   * Compute frame properties for current timestamp.
   */
  public computeFrame(
    now: number = typeof performance !== "undefined" ? performance.now() : 0,
  ): SelectionAttentionFrame {
    switch (this.state) {
      case "idle":
        return {
          opacity: ATTENTION_STATIC_OPACITY,
          widthMultiplier: ATTENTION_STATIC_WIDTH_MULTIPLIER,
          state: "idle",
          active: false,
        };

      case "camera-flight":
      case "rest":
      case "static-fallback":
        return {
          opacity: this.state === "camera-flight" ? ATTENTION_FLIGHT_OPACITY : ATTENTION_STATIC_OPACITY,
          widthMultiplier: ATTENTION_STATIC_WIDTH_MULTIPLIER,
          state: this.state,
          active: false,
        };

      case "intro": {
        const elapsed = Math.max(0, now - this.startTime);
        if (elapsed >= ATTENTION_INTRO_DURATION_MS) {
          // The last flash has settled: rest, and stop asking for frames.
          this.state = "rest";
          return this.computeFrame(now);
        }

        const { opacity, width: widthMultiplier } = attentionIntroValues(elapsed);

        return {
          opacity: Number(opacity.toFixed(3)),
          widthMultiplier: Number(widthMultiplier.toFixed(3)),
          state: "intro",
          active: true,
        };
      }
    }
  }

  /**
   * Reset/cancel state.
   */
  public reset(): void {
    this.state = "idle";
    this.currentSelectionId = null;
    this.currentGeneration = 0;
    this.startTime = 0;
  }
}
