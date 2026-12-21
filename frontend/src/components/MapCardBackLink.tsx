import { ArrowLeft } from "lucide-react";

export type SurfaceCardBack = { title: string; detail: string; onBack: () => void };

/**
 * A panel opened from a map card (a live vehicle's, a line's, or an estimated
 * train's): back to that card, on the map where the rider left it.
 */
export function SurfaceCardBackLink({ back }: { back: SurfaceCardBack }) {
  return (
    <button
      type="button"
      className="impact-card-map-btn surface-stop-station-link surface-route-back-link"
      onClick={back.onBack}
      aria-label={`${back.detail}: ${back.title}`}
      data-card-back
    >
      <ArrowLeft size={16} aria-hidden="true" />
      <span>
        <strong>{back.title}</strong>
        <small>{back.detail}</small>
      </span>
    </button>
  );
}
