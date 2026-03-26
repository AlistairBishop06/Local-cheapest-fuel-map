import math
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

import requests
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles


FUELMAP_BASE_URL = "https://fuelmap.co.uk"
SUPERPRICES_URL = f"{FUELMAP_BASE_URL}/api/superprices.php"
STATION_URL = f"{FUELMAP_BASE_URL}/api/station.php"


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)

    a = (
        math.sin(dphi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    )
    return 2 * r * math.asin(math.sqrt(a))


@dataclass(frozen=True)
class StationPricePoint:
    station_id: int
    lat: float
    lng: float
    brand_id: int
    town_id: int
    prices: Dict[str, float]


class FuelMapCache:
    def __init__(self, ttl_s: int = 300) -> None:
        self.ttl_s = ttl_s
        self._loaded_at: float = 0.0
        self._features: List[StationPricePoint] = []
        self._brand_map: Dict[str, str] = {}
        self._town_map: Dict[str, Any] = {}

    def get(self) -> Tuple[List[StationPricePoint], Dict[str, str], Dict[str, Any]]:
        now = time.time()
        if self._features and (now - self._loaded_at) < self.ttl_s:
            return self._features, self._brand_map, self._town_map

        try:
            r = requests.get(SUPERPRICES_URL, timeout=60)
            r.raise_for_status()
            data = r.json()
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Failed to fetch Fuel Map data: {e}")

        features: List[StationPricePoint] = []
        for f in data.get("features", []):
            try:
                props = f["properties"]
                coords = f["geometry"]["coordinates"]
                lng = float(coords[0])
                lat = float(coords[1])
                station_id = int(props["i"])
                brand_id = int(props.get("b", 0))
                town_id = int(props.get("t", 0))
                prices = {
                    k: float(v)
                    for k, v in props.items()
                    if k not in {"i", "b", "t"} and isinstance(v, (int, float))
                }
                features.append(
                    StationPricePoint(
                        station_id=station_id,
                        lat=lat,
                        lng=lng,
                        brand_id=brand_id,
                        town_id=town_id,
                        prices=prices,
                    )
                )
            except Exception:
                continue

        self._features = features
        self._brand_map = data.get("b", {}) or {}
        self._town_map = data.get("t", {}) or {}
        self._loaded_at = now
        return self._features, self._brand_map, self._town_map


cache = FuelMapCache(ttl_s=300)
app = FastAPI(title="Fuel Map Nearby Cheapest")


app.mount("/static", StaticFiles(directory="static"), name="static")


@app.get("/")
def index() -> FileResponse:
    return FileResponse("static/index.html")


def fetch_station_details(station_id: int) -> Dict[str, Any]:
    try:
        r = requests.get(STATION_URL, params={"id": station_id}, timeout=30)
        r.raise_for_status()
        return r.json()
    except Exception:
        return {"station_id": station_id}


def percentile(sorted_vals: List[float], p: float) -> Optional[float]:
    if not sorted_vals:
        return None
    if p <= 0:
        return sorted_vals[0]
    if p >= 1:
        return sorted_vals[-1]
    idx = int(round((len(sorted_vals) - 1) * p))
    return sorted_vals[idx]


@app.get("/api/cheapest")
def cheapest(
    lat: float = Query(..., ge=-90, le=90),
    lng: float = Query(..., ge=-180, le=180),
    radius_km: float = Query(10.0, gt=0, le=100),
    fuels: str = Query("E10,B7S", description="Comma-separated fuel codes, e.g. E10,B7S"),
    limit: int = Query(5, gt=0, le=25),
    include_station_details: bool = Query(True),
) -> Dict[str, Any]:
    features, brand_map, town_map = cache.get()
    fuel_codes = [f.strip() for f in fuels.split(",") if f.strip()]
    if not fuel_codes:
        raise HTTPException(status_code=400, detail="No fuel codes provided")

    in_radius: List[Tuple[StationPricePoint, float]] = []
    for s in features:
        d = haversine_km(lat, lng, s.lat, s.lng)
        if d <= radius_km:
            in_radius.append((s, d))

    def station_summary(s: StationPricePoint, d_km: float) -> Dict[str, Any]:
        town_obj = town_map.get(str(s.town_id))
        town_name = None
        county = None
        if isinstance(town_obj, dict):
            town_name = town_obj.get("name")
            county = town_obj.get("urlcounty")
        return {
            "station_id": s.station_id,
            "lat": s.lat,
            "lng": s.lng,
            "distance_km": round(d_km, 3),
            "brand": brand_map.get(str(s.brand_id)),
            "town": town_name,
            "county": county,
            "prices": s.prices,
        }

    results_by_fuel: Dict[str, Any] = {}
    for fuel in fuel_codes:
        candidates: List[Tuple[float, float, StationPricePoint]] = []
        for s, d_km in in_radius:
            price = s.prices.get(fuel)
            if price is None:
                continue
            candidates.append((price, d_km, s))
        candidates.sort(key=lambda x: (x[0], x[1], x[2].station_id))

        top = candidates[:limit]
        top_list = [
            {
                **station_summary(s, d_km),
                "fuel_code": fuel,
                "price_ppl": price,
            }
            for price, d_km, s in top
        ]

        all_prices = sorted([p for p, _, _ in candidates])
        cheapest_item = top_list[0] if top_list else None
        if cheapest_item and include_station_details:
            cheapest_item = {
                **cheapest_item,
                "details": fetch_station_details(int(cheapest_item["station_id"])),
            }

        results_by_fuel[fuel] = {
            "cheapest": cheapest_item,
            "top": top_list,
            "stats": {
                "stations_with_price": len(candidates),
                "min_ppl": all_prices[0] if all_prices else None,
                "p25_ppl": percentile(all_prices, 0.25),
                "median_ppl": percentile(all_prices, 0.50),
                "p75_ppl": percentile(all_prices, 0.75),
                "max_ppl": all_prices[-1] if all_prices else None,
            },
        }

    return {
        "query": {
            "lat": lat,
            "lng": lng,
            "radius_km": radius_km,
            "fuels": fuel_codes,
            "limit": limit,
        },
        "counts": {
            "stations_in_radius": len(in_radius),
            "total_stations_indexed": len(features),
        },
        "results": results_by_fuel,
        "source": {
            "superprices": SUPERPRICES_URL,
            "station": STATION_URL,
            "cached_ttl_s": cache.ttl_s,
        },
    }

