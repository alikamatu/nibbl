/** Location helpers shared by the ordering page, the dashboard and riders. */

export type LatLng = { lat: number; lng: number };

/** Ask the phone for where it is. Resolves with a clear message on failure. */
export function currentLocation(): Promise<LatLng> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("This browser can't share your location. Search for your address instead."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (err) =>
        reject(
          new Error(
            err.code === err.PERMISSION_DENIED
              ? "Location is turned off for this site. Allow it in your browser, or search for your address."
              : err.code === err.TIMEOUT
                ? "Finding your location took too long. Try again, or search for your address."
                : "We couldn't find your location. Search for your address instead."
          )
        ),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  });
}

/** Directions from wherever the rider is, in their phone's maps app. */
export function directionsUrl(p: LatLng) {
  return `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;
}

/** The same spot on OpenStreetMap, for anyone without Google Maps. */
export function osmUrl(p: LatLng) {
  return `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=18/${p.lat}/${p.lng}`;
}

export function km(n: number) {
  return `${n.toFixed(1)} km`;
}

/** Straight-line distance, for sorting branches nearest first in the browser. */
export function straightKm(a: LatLng, b: LatLng) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}
