/** TreeOneOne serves Austin, Texas. Shared map / geo defaults. */

export const AUSTIN = {
  name: 'Austin, TX',
  lat: 30.2672,
  lng: -97.7431,
  /** City-scale view (downtown + neighborhoods). */
  zoom: 12,
  /**
   * Soft “outside Austin area” radius in km (~metro / nearby suburbs).
   * Submissions beyond this are allowed but warned.
   */
  softRadiusKm: 60,
};

/** Approximate distance between two WGS84 points (km). */
export function distanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const r = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(a));
}

export function isFarFromAustin(lat, lng, radiusKm = AUSTIN.softRadiusKm) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return distanceKm(lat, lng, AUSTIN.lat, AUSTIN.lng) > radiusKm;
}
