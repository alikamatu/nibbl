// Package geo measures distances and looks up places on OpenStreetMap.
package geo

import "math"

const earthRadiusKm = 6371.0088

// DefaultRoadFactor turns straight-line distance into likely road distance.
const DefaultRoadFactor = 1.3

// StraightKm is the great-circle (haversine) distance between two points.
func StraightKm(lat1, lng1, lat2, lng2 float64) float64 {
	rad := math.Pi / 180
	dLat := (lat2 - lat1) * rad
	dLng := (lng2 - lng1) * rad
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*rad)*math.Cos(lat2*rad)*math.Sin(dLng/2)*math.Sin(dLng/2)
	return 2 * earthRadiusKm * math.Asin(math.Min(1, math.Sqrt(a)))
}

// RoadKm estimates road distance: straight line times the road factor,
// rounded to 100 m. A factor below 1 makes no sense and is treated as 1.
func RoadKm(lat1, lng1, lat2, lng2, factor float64) float64 {
	if factor < 1 {
		factor = 1
	}
	return math.Round(StraightKm(lat1, lng1, lat2, lng2)*factor*10) / 10
}
