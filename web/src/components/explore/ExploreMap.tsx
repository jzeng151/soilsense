import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as GLMap } from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";

// MapLibre v6 resolves its worker next to its own module by default, which a bundled build does not ship.
// Point it at the worker file Vite emits so GeoJSON sources (ZIP outline, field outlines) load.
maplibregl.setWorkerUrl(maplibreWorkerUrl);
import "maplibre-gl/dist/maplibre-gl.css";
import { useContext, useEffect, useRef } from "react";
import { NavRailContext } from "./ExploreRail";
import type { FieldBoundary } from "../../../../src/shared/fields";
import type { ExploreLocation } from "./location";

/** Current rail width (--rail-w follows the rail's open/minimized toggle); `fallback` if CSS is unavailable. */
const railWidth = (fallback: number) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--rail-w")) || fallback;
function fieldPadding(container: HTMLElement) {
  const width = container.clientWidth;
  const left = railWidth(76);
  // Follow the actual floating panel, including its gutters. Phone sheets sit below the map.
  const panel = container.closest(".explore-page")?.querySelector<HTMLElement>(".explore-assistant:not([hidden])");
  const right = panel && window.matchMedia("(width > 700px)").matches ? width - panel.getBoundingClientRect().left : 0;
  return { top: 0, bottom: 0, left, right };
}
export const NASA_TILES =
  "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg";
export const MODIS_TILES =
  "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/2025-07-29/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg";
export const USGS_TILES =
  "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}";
interface Props {
  panelMode?: "plan" | "chat" | "closed";
  location: ExploreLocation | null;
  imagery: "usgs" | "modis";
  fields: FieldBoundary[];
  selected: string[];
  showFields: boolean;
  boundary: GeoJSON.FeatureCollection | null;
  showBoundary: boolean;
  rotating: boolean;
  onInteract: () => void;
  onSelect: (field: FieldBoundary) => void;
  onReady: (map: GLMap | null) => void;
  onError: () => void;
  label: string;
}
const empty: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};
export function ExploreMap(props: Props) {
  const { open: railOpen } = useContext(NavRailContext);
  const el = useRef<HTMLDivElement>(null),
    map = useRef<GLMap | null>(null),
    latest = useRef(props);
  latest.current = props;
  useEffect(() => {
    if (!el.current) return;
    let m: GLMap;
    try {
      m = new maplibregl.Map({
        container: el.current,
        center: [-95, 30],
        zoom: 1.3,
        minZoom: 0.5,
        maxZoom: 18,
        attributionControl: { compact: true },
        style: {
          version: 8,
          projection: { type: "globe" },
          sources: {
            nasa: {
              type: "raster",
              tiles: [NASA_TILES],
              tileSize: 256,
              maxzoom: 8,
              attribution: "NASA GIBS · Blue Marble",
            },
            usgs: {
              type: "raster",
              tiles: [USGS_TILES],
              tileSize: 256,
              maxzoom: 16,
              attribution: "USGS The National Map",
            },
            modis: {
              type: "raster",
              tiles: [MODIS_TILES],
              tileSize: 256,
              maxzoom: 9,
              attribution: "NASA GIBS · MODIS Terra · 2025-07-29",
            },
          },
          layers: [
            { id: "earth", type: "raster", source: "nasa" },
            {
              id: "usgs",
              type: "raster",
              source: "usgs",
              minzoom: 8,
              paint: {
                "raster-opacity": [
                  "interpolate",
                  ["linear"],
                  ["zoom"],
                  8,
                  0,
                  10,
                  1,
                ],
              },
            },
            {
              id: "modis",
              type: "raster",
              source: "modis",
              layout: { visibility: "none" },
              minzoom: 3,
            },
          ],
        },
      });
    } catch {
      latest.current.onError();
      return;
    }
    map.current = m;
    const resize = new ResizeObserver(() => m.resize());
    resize.observe(el.current);
    // The credits share the bottom-right corner with the Layers button and wrap when the visible map narrows
    // (rail open, planner open, longer field-outline credits). Publish their height so Layers always sits above them.
    const corner = el.current.querySelector<HTMLElement>(".maplibregl-ctrl-bottom-right");
    const page = el.current.closest<HTMLElement>(".explore-page");
    const credits = corner && page ? new ResizeObserver(() => page.style.setProperty("--attrib-h", `${corner.offsetHeight}px`)) : null;
    if (corner) credits?.observe(corner);
    m.addControl(
      new maplibregl.ScaleControl({ unit: "imperial" }),
      "bottom-left",
    );
    m.on("error", (e) => {
      if (e.error?.message?.includes("WebGL")) latest.current.onError();
    });
    // Also collapse on rotation into short landscape, not just on an initial phone load.
    const compact = window.matchMedia("(max-width: 700px), (max-height: 540px)");
    const compactCredits = () => {
      if (compact.matches) corner?.querySelector(".maplibregl-compact")?.classList.remove("maplibregl-compact-show");
    };
    compact.addEventListener("change", compactCredits);
    m.on("load", () => {
      compactCredits();
      const css = getComputedStyle(el.current!);
      const line = css.getPropertyValue("--color-on-data").trim() || "white";
      const selected = css.getPropertyValue("--color-accent").trim();
      const fill = css.getPropertyValue("--color-data").trim();
      m.addSource("fields", { type: "geojson", data: empty, attribution: 'USDA NASS Crop Sequence Boundaries (not surveyed parcel lines)' });
      m.addLayer({
        id: "field-fill",
        type: "fill",
        source: "fields",
        paint: {
          "fill-color": [
            "case",
            ["boolean", ["get", "selected"], false],
            selected,
            fill,
          ],
          "fill-opacity": 0.25,
        },
      });
      m.addLayer({
        id: "field-line",
        type: "line",
        source: "fields",
        paint: {
          "line-color": line,
          "line-width": [
            "case",
            ["boolean", ["get", "selected"], false],
            4,
            1.5,
          ],
        },
      });
      m.addSource("zip", { type: "geojson", data: empty, attribution: 'U.S. Census Bureau · 2020 ZCTA (approximate postal area)' });
      m.addLayer({
        id: "zip-line",
        type: "line",
        source: "zip",
        paint: {
          "line-color": line,
          "line-width": 3,
          "line-dasharray": [3, 2],
        },
      });
      m.on("click", "field-fill", (e) => {
        const id = e.features?.[0]?.properties?.id;
        const f = latest.current.fields.find((f) => f.id === id);
        if (f) latest.current.onSelect(f);
      });
      m.on("mouseenter", "field-fill", () => {
        m.getCanvas().style.cursor = "pointer";
      });
      m.on("mouseleave", "field-fill", () => {
        m.getCanvas().style.cursor = "";
      });
      latest.current.onReady(m);
    });
    const stop = () => latest.current.onInteract();
    const container = el.current;
    container.addEventListener('keydown', stop);
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = () => { if (motion.matches) m.stop(); };
    motion.addEventListener('change', onMotion);
    m.on("mousedown", stop);
    m.on("touchstart", stop);
    m.on("wheel", stop);
    let longitude = -95;
    const spin = window.setInterval(() => {
      if (
        latest.current.rotating &&
        !latest.current.location &&
        m.loaded() &&
        !m.isMoving() &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        longitude += 3;
        m.easeTo({ center: [longitude, 30], duration: 2000, easing: (t) => t });
      }
    }, 2200);
    return () => {
      container.removeEventListener('keydown', stop);
      motion.removeEventListener('change', onMotion);
      resize.disconnect();
      credits?.disconnect();
      compact.removeEventListener("change", compactCredits);
      clearInterval(spin);
      latest.current.onReady(null);
      m.remove();
      map.current = null;
    };
  }, []);
  useEffect(() => {
    if (!props.rotating && !props.location) map.current?.stop();
  }, [props.rotating]);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const apply = (animate = true) => {
      const p = props.location;
      const camera = p
        ? {
            center: [p.lon, p.lat] as [number, number],
            zoom: p.zip ? 12 : 14,
            // Keep the field centred in the map area left visible by the rail (open or minimized) and Sprout panel.
            padding: fieldPadding(m.getContainer()),
          }
        : {
            center: [-95, 30] as [number, number],
            zoom: window.innerWidth > 700 ? 2.3 : 1.6,
            padding: {
              top: 0,
              bottom: window.innerWidth > 700 ? 0 : 240,
              left: 0,
              right: window.innerWidth > 700 ? 400 : 0,
            },
          };
      if (!p || !animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches)
        m.jumpTo(camera);
      else {
        // A flight interpolates a snapshot of the transform. Reapply a resize that
        // happened mid-flight, or its final frame restores the old canvas center.
        const { clientWidth, clientHeight } = m.getContainer();
        m.flyTo({ ...camera, duration: 2400, essential: false });
        m.once("moveend", () => {
          const container = m.getContainer();
          if (container.clientWidth !== clientWidth || container.clientHeight !== clientHeight) m.resize();
        });
      }
    };
    apply();
    const breakpoint = window.matchMedia('(max-width: 700px)');
    const onBreakpoint = () => { if (!props.location) apply(false); };
    breakpoint.addEventListener('change', onBreakpoint);
    return () => breakpoint.removeEventListener('change', onBreakpoint);
  }, [props.location, props.panelMode]);
  useEffect(() => {
    const m = map.current;
    if (!m || !props.location) return;
    // The rail overlays the canvas: toggling it doesn't trigger MapLibre's resize observer.
    // Adjust only the padding, preserving pan/zoom and letting any flight finish first.
    const sync = () => {
      if (m.isMoving() || !m.getContainer().clientWidth) return;
      const padding = fieldPadding(m.getContainer());
      const current = m.getPadding();
      if (current.left !== padding.left || current.right !== padding.right) m.setPadding(padding);
    };
    sync();
    m.on("moveend", sync);
    m.on("resize", sync);
    return () => {
      m.off("moveend", sync);
      m.off("resize", sync);
    };
  }, [railOpen, props.location, props.panelMode]);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const apply = () => {
      if (!m.getSource("fields")) return;
      (m.getSource("fields") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: props.fields.map((f) => ({
          type: "Feature",
          properties: { id: f.id, selected: props.selected.includes(f.id) },
          geometry: { type: "Polygon", coordinates: f.polygon },
        })),
      });
      (m.getSource("zip") as GeoJSONSource).setData(props.boundary ?? empty);
      for (const id of ["field-fill", "field-line"])
        m.setLayoutProperty(
          id,
          "visibility",
          props.showFields ? "visible" : "none",
        );
      m.setLayoutProperty(
        "zip-line",
        "visibility",
        props.showBoundary ? "visible" : "none",
      );
      m.setLayoutProperty(
        "usgs",
        "visibility",
        props.imagery === "usgs" ? "visible" : "none",
      );
      m.setLayoutProperty(
        "modis",
        "visibility",
        props.imagery === "modis" ? "visible" : "none",
      );
    };
    if (m.getSource("fields")) apply();
    else m.once("load", apply);
    return () => {
      m.off("load", apply);
    };
  }, [
    props.fields,
    props.selected,
    props.showFields,
    props.boundary,
    props.showBoundary,
    props.imagery,
  ]);
  useEffect(() => {
    const m = map.current;
    if (!m || !props.location) return;
    const p = props.location;
    const marker = new maplibregl.Marker({
      color: getComputedStyle(el.current!)
        .getPropertyValue("--color-cta")
        .trim(),
    })
      .setLngLat([p.lon, p.lat])
      .addTo(m);
    return () => {
      marker.remove();
    };
  }, [props.location]);
  return (
    <div
      ref={el}
      className="explore-map"
      role="region"
      aria-label={props.label}
    />
  );
}
