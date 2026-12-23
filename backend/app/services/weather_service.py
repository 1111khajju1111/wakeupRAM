"""Weather from Open-Meteo: no key, no account, and only a city name is sent.
The free service is for non-commercial use; see docs/ENVIRONMENT.md."""
import time
from dataclasses import asdict, dataclass

import httpx

GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
CACHE_SECONDS = 600
_cache: dict[str, tuple[float, "Weather"]] = {}


class WeatherUnavailable(RuntimeError):
    pass


class PlaceNotFound(RuntimeError):
    pass


@dataclass(frozen=True)
class Weather:
    place: str
    temperature_c: float
    condition: str
    today_min_c: float
    today_max_c: float
    rain_chance_percent: int | None
    tomorrow_min_c: float
    tomorrow_max_c: float
    tomorrow_rain_chance_percent: int | None
    observed_at: str

    def as_dict(self) -> dict:
        return asdict(self)


def condition_for(code: int) -> str:
    """WMO weather codes, reduced to what's worth saying aloud."""
    if code == 0:
        return "clear"
    if code in (1, 2):
        return "partly_cloudy"
    if code == 3:
        return "cloudy"
    if code in (45, 48):
        return "fog"
    if code in (95, 96, 99):
        return "thunderstorm"
    if 71 <= code <= 77 or code in (85, 86):
        return "snow"
    if 51 <= code <= 67 or 80 <= code <= 82:
        return "rain"
    return "unknown"


def _get(url: str, params: dict) -> dict:
    try:
        response = httpx.get(url, params=params, timeout=10.0)
        if response.status_code != 200:
            raise WeatherUnavailable(f"HTTP {response.status_code}")
        return response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise WeatherUnavailable("network error") from exc


def get_weather(place: str) -> Weather:
    key = place.strip().casefold()
    cached = _cache.get(key)
    if cached and time.monotonic() - cached[0] < CACHE_SECONDS:
        return cached[1]
    results = _get(GEOCODE_URL, {"name": place.strip(), "count": 1, "language": "en", "format": "json"}).get("results")
    if not results:
        raise PlaceNotFound(place)
    spot = results[0]
    body = _get(
        FORECAST_URL,
        {
            "latitude": spot["latitude"],
            "longitude": spot["longitude"],
            "current": "temperature_2m,weather_code",
            "daily": "temperature_2m_max,temperature_2m_min,precipitation_probability_max",
            "timezone": "auto",
            "forecast_days": 2,
        },
    )
    try:
        daily = body["daily"]
        weather = Weather(
            place=spot["name"],
            temperature_c=body["current"]["temperature_2m"],
            condition=condition_for(int(body["current"]["weather_code"])),
            today_min_c=daily["temperature_2m_min"][0],
            today_max_c=daily["temperature_2m_max"][0],
            rain_chance_percent=daily["precipitation_probability_max"][0],
            tomorrow_min_c=daily["temperature_2m_min"][1],
            tomorrow_max_c=daily["temperature_2m_max"][1],
            tomorrow_rain_chance_percent=daily["precipitation_probability_max"][1],
            observed_at=body["current"]["time"],
        )
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise WeatherUnavailable("unexpected response") from exc
    if len(_cache) > 500:
        _cache.clear()
    _cache[key] = (time.monotonic(), weather)
    return weather
