/**
 * A stand-in for a MapLibre map, enough to resolve presses and fire events
 * without WebGL. Screen space is map space: `project([x, y])` is `{ x, y }`.
 *
 * Each feature is drawn on one layer at `at` (screen pixels) and is hit by a
 * point or box within `radius` of it. queryRenderedFeatures returns them in
 * the order given, so list the topmost first, as MapLibre does.
 *
 * Sources and style layers are kept too (addSource, addLayer and the rest),
 * enough to install and remove surface layers, and `bounds` is the view
 * `getBounds()` reports, as [west, south, east, north].
 */
export function createFakeMap({ features = [], layers = [], zoom = 14, bounds = [-79.5, 43.6, -79.3, 43.7] } = {}) {
  const drawn = new Set([...layers, ...features.map((feature) => feature.layer)]);
  const styleLayers = [];
  const sources = {};
  const paint = [];
  let view = bounds;
  const handlers = [];
  const canvasListeners = [];
  const canvas = { style: { cursor: "" } };
  const filters = new Map();
  const images = new Set();
  let resolver = null;

  const hits = (feature, geometry) => {
    const { x, y } = feature.at;
    const radius = feature.radius ?? 2;
    if (Array.isArray(geometry[0])) {
      const [[minX, minY], [maxX, maxY]] = geometry;
      const dx = Math.max(minX - x, 0, x - maxX);
      const dy = Math.max(minY - y, 0, y - maxY);
      return Math.hypot(dx, dy) <= radius;
    }
    const [px, py] = Array.isArray(geometry) ? geometry : [geometry.x, geometry.y];
    return Math.hypot(px - x, py - y) <= radius;
  };

  const rendered = (feature) => ({
    layer: { id: feature.layer },
    properties: feature.properties ?? {},
    geometry: feature.geometry ?? { type: "Point", coordinates: [feature.at.x, feature.at.y] },
  });

  const map = {
    getLayer: (id) => styleLayers.find((layer) => layer.id === id) ?? (drawn.has(id) ? { id } : undefined),
    getZoom: () => zoom,
    project: ([x, y]) => ({ x, y }),
    queryRenderedFeatures(geometry, { layers: wanted = [] } = {}) {
      return features
        .filter((feature) => wanted.includes(feature.layer) && hits(feature, geometry))
        .map(rendered);
    },
    on(type, layerOrHandler, maybeHandler) {
      const layer = typeof layerOrHandler === "string" ? layerOrHandler : null;
      handlers.push({ type, layer, handler: maybeHandler ?? layerOrHandler });
      return map;
    },
    off(type, layerOrHandler, maybeHandler) {
      const layer = typeof layerOrHandler === "string" ? layerOrHandler : null;
      const handler = maybeHandler ?? layerOrHandler;
      const index = handlers.findIndex((registered) => (
        registered.type === type && registered.layer === layer && registered.handler === handler
      ));
      if (index >= 0) handlers.splice(index, 1);
      return map;
    },
    getBounds: () => ({
      getWest: () => view[0],
      getSouth: () => view[1],
      getEast: () => view[2],
      getNorth: () => view[3],
    }),
    getStyle: () => ({ layers: styleLayers }),
    addSource(id, config) {
      sources[id] = { ...config, setData(data) { sources[id].data = data; } };
    },
    removeSource(id) { delete sources[id]; },
    addLayer(layer, beforeId) {
      const index = beforeId ? styleLayers.findIndex((existing) => existing.id === beforeId) : -1;
      if (index >= 0) styleLayers.splice(index, 0, layer);
      else styleLayers.push(layer);
      drawn.add(layer.id);
    },
    removeLayer(id) {
      const index = styleLayers.findIndex((layer) => layer.id === id);
      if (index >= 0) styleLayers.splice(index, 1);
      drawn.delete(id);
    },
    moveLayer: () => undefined,
    setPaintProperty: (layer, property, value) => { paint.push({ layer, property, value }); },
    getPaintProperty: () => undefined,
    setLayoutProperty(layerId, property, value) {
      const layer = styleLayers.find((existing) => existing.id === layerId);
      if (layer) layer.layout = { ...layer.layout, [property]: value };
    },
    removeImage: (id) => { images.delete(id); },
    getCanvas: () => canvas,
    getCanvasContainer: () => ({
      addEventListener: (type, handler) => canvasListeners.push({ type, handler }),
    }),
    setMissingStyleImageResolver: (next) => { resolver = next; },
    hasImage: (id) => images.has(id),
    addImage: (id) => { images.add(id); },
    getSource: (id) => sources[id],
    setFeatureState: () => undefined,
    setFilter: (layerId, filter) => { filters.set(layerId, filter); },
  };

  /** The layers and events listened to: `click`, `click transit-impacts-line`. */
  const registrations = () => handlers.map(({ type, layer }) => (layer ? `${type} ${layer}` : type));

  /**
   * Fires an event as MapLibre would: the map-wide handlers, and each layer
   * handler whose layer has a feature under the point (given as `features`).
   */
  function fire(type, { point = { x: 0, y: 0 }, originalEvent, layer } = {}) {
    const event = {
      point,
      lngLat: { toArray: () => [point.x, point.y] },
      originalEvent,
    };
    for (const registered of handlers) {
      if (registered.type !== type) continue;
      if (registered.layer === null) {
        if (!layer) registered.handler(event);
        continue;
      }
      if (layer && registered.layer !== layer) continue;
      const under = map.queryRenderedFeatures([point.x, point.y], { layers: [registered.layer] });
      if (type === "mouseleave" ? layer === registered.layer : under.length > 0) {
        registered.handler({ ...event, features: under });
      }
    }
  }

  return {
    map,
    fire,
    registrations,
    sources,
    paint,
    /** The style layers added, bottom to top. */
    layerIds: () => styleLayers.map((layer) => layer.id),
    /** Moves the view `getBounds()` reports. */
    setBounds: (next) => { view = next; },
    canvas,
    filters,
    canvasListeners,
    missingImageResolver: () => resolver,
  };
}
