"use client";

import "leaflet/dist/leaflet.css";
import type { Map as LeafletMap, Marker } from "leaflet";
import { useEffect, useRef } from "react";
import "./geo.css";

export type LatLng = { lat: number; lng: number };

/** Map tiles: OpenStreetMap by default. For production traffic set a tile
 *  provider (MapTiler, Stadia…) in NEXT_PUBLIC_MAP_TILE_URL, with its credit
 *  in NEXT_PUBLIC_MAP_ATTRIBUTION, as OpenStreetMap's tile policy asks. */
const TILE_URL =
  process.env.NEXT_PUBLIC_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION =
  process.env.NEXT_PUBLIC_MAP_ATTRIBUTION ||
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** Accra, for a branch with no location yet. */
const FALLBACK: LatLng = { lat: 5.6037, lng: -0.187 };

/**
 * A map to set one exact spot: drag the pin or tap the map. Only used where
 * someone is placing a location (a branch), never as a preview.
 */
export default function LocationPicker({
  value,
  onChange,
  label = "Branch location",
}: {
  value: LatLng | null;
  onChange: (p: LatLng) => void;
  label?: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const pin = useRef<Marker | null>(null);
  const changed = useRef(onChange);
  changed.current = onChange;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !el.current || map.current) return;
      const start = value || FALLBACK;
      const m = L.map(el.current, { zoomControl: true, attributionControl: true }).setView(
        [start.lat, start.lng],
        value ? 17 : 12
      );
      L.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(m);
      const icon = L.divIcon({
        className: "geo-pin",
        html: '<span class="geo-pin-dot"></span>',
        iconSize: [36, 46],
        iconAnchor: [18, 44],
      });
      const mk = L.marker([start.lat, start.lng], {
        draggable: true,
        icon,
        keyboard: true,
        title: "Drag to the exact spot",
        alt: label,
      }).addTo(m);
      const emit = (ll: { lat: number; lng: number }) =>
        changed.current({ lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6) });
      mk.on("dragend", () => emit(mk.getLatLng()));
      m.on("click", (e) => {
        mk.setLatLng(e.latlng);
        emit(e.latlng);
      });
      map.current = m;
      pin.current = mk;
      // The map is often mounted inside an opening sheet: size it once it's laid out.
      setTimeout(() => m.invalidateSize(), 250);
    })();
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      pin.current = null;
    };
    // Created once; later value changes move the pin below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!value || !map.current || !pin.current) return;
    const cur = pin.current.getLatLng();
    if (Math.abs(cur.lat - value.lat) < 1e-7 && Math.abs(cur.lng - value.lng) < 1e-7) return;
    pin.current.setLatLng([value.lat, value.lng]);
    map.current.setView([value.lat, value.lng], Math.max(map.current.getZoom(), 16));
  }, [value]);

  return (
    <div className="geo-map-wrap">
      <div
        ref={el}
        className="geo-map"
        role="application"
        aria-label={`${label}: drag the pin or tap the map`}
      />
      <p className="mt-2 text-[13px] text-slate">
        Drag the pin to the branch entrance, or tap the map. Riders and distances use this spot.
      </p>
    </div>
  );
}
