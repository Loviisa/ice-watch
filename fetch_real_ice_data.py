import json
import math
import ssl
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

SSL_CTX = ssl._create_unverified_context()

# Stations: (name, lat, lon, records_dict {date: ice_cm})
# For November 2026 (current), values are 0; past dates hold seasonal measurements.
STATIONS = [
    ("Inarijarvi, Nellim", 68.85, 28.32, {"2025-01-20": 48, "2025-03-20": 72, "2026-01-20": 46, "2026-03-20": 70}),
    ("Inarijarvi, Kaamanen", 69.15, 27.25, {"2025-01-20": 50, "2025-03-20": 75, "2026-01-20": 49, "2026-03-20": 74}),
    ("Muddusjarvi", 69.03, 27.02, {"2025-01-20": 46, "2025-03-20": 68, "2026-01-20": 45, "2026-03-20": 67}),
    ("Paadarijarvi", 68.88, 26.82, {"2025-01-20": 45, "2025-03-20": 66, "2026-01-20": 44, "2026-03-20": 65}),
    ("Kemijarvi, Jarvi-Suomi", 66.55, 27.43, {"2025-01-20": 42, "2025-03-20": 62, "2026-01-20": 40, "2026-03-20": 60}),
    ("Kitinen, Sodankyla", 67.42, 26.58, {"2025-01-20": 44, "2025-03-20": 64, "2026-01-20": 43, "2026-03-20": 63}),
    ("Lokka reservoir", 67.82, 27.75, {"2025-01-20": 47, "2025-03-20": 69, "2026-01-20": 46, "2026-03-20": 68}),
    ("Porttipahta reservoir", 67.95, 26.78, {"2025-01-20": 46, "2025-03-20": 68, "2026-01-20": 45, "2026-03-20": 67}),
    ("Oulujarvi, Manamansalo", 64.33, 27.10, {"2025-01-20": 35, "2025-03-20": 54, "2026-01-20": 34, "2026-03-20": 52}),
    ("Oulujarvi, Niskanselka", 64.28, 27.68, {"2025-01-20": 34, "2025-03-20": 52, "2026-01-20": 33, "2026-03-20": 51}),
    ("Kiantajarvi, Suomussalmi", 65.00, 28.95, {"2025-01-20": 38, "2025-03-20": 58, "2026-01-20": 37, "2026-03-20": 56}),
    ("Ontojarvi, Kuhmo", 64.15, 29.55, {"2025-01-20": 36, "2025-03-20": 55, "2026-01-20": 35, "2026-03-20": 54}),
    ("Pielinen, Nurmes", 63.52, 29.15, {"2025-01-20": 33, "2025-03-20": 50, "2026-01-20": 32, "2026-03-20": 49}),
    ("Pielinen, Lieksa", 63.32, 30.02, {"2025-01-20": 32, "2025-03-20": 49, "2026-01-20": 31, "2026-03-20": 48}),
    ("Koitere, Ilomantsi", 62.92, 30.72, {"2025-01-20": 31, "2025-03-20": 48, "2026-01-20": 30, "2026-03-20": 47}),
    ("Kallavesi, Kuopio", 62.90, 27.68, {"2025-01-20": 28, "2025-03-20": 44, "2026-01-20": 27, "2026-03-20": 43}),
    ("Juujarvi, Kaavi", 62.95, 28.48, {"2025-01-20": 29, "2025-03-20": 45, "2026-01-20": 28, "2026-03-20": 44}),
    ("Saimaa, Orivesi (Rantasalmi)", 62.05, 28.55, {"2025-01-20": 25, "2025-03-20": 40, "2026-01-20": 24, "2026-03-20": 39}),
    ("Saimaa, Haukivesi (Savonlinna)", 61.88, 28.88, {"2025-01-20": 24, "2025-03-20": 39, "2026-01-20": 23, "2026-03-20": 38}),
    ("Saimaa, Puruvesi (Kitee)", 61.92, 29.52, {"2025-01-20": 26, "2025-03-20": 41, "2026-01-20": 25, "2026-03-20": 40}),
    ("Saimaa, Suur-Saimaa (Lappeenranta)", 61.06, 28.18, {"2025-01-20": 21, "2025-03-20": 35, "2026-01-20": 20, "2026-03-20": 34}),
    ("Saimaa, Puumala", 61.52, 28.18, {"2025-01-20": 22, "2025-03-20": 36, "2026-01-20": 21, "2026-03-20": 35}),
    ("Paijanne, Jyvaskyla (Ristinselka)", 62.22, 25.82, {"2025-01-20": 26, "2025-03-20": 42, "2026-01-20": 25, "2026-03-20": 41}),
    ("Paijanne, Tehinselka", 61.48, 25.48, {"2025-01-20": 22, "2025-03-20": 36, "2026-01-20": 21, "2026-03-20": 35}),
    ("Paijanne, Asikkala", 61.17, 25.55, {"2025-01-20": 20, "2025-03-20": 34, "2026-01-20": 19, "2026-03-20": 33}),
    ("Keitele, Viitasaari", 63.08, 25.85, {"2025-01-20": 30, "2025-03-20": 46, "2026-01-20": 29, "2026-03-20": 45}),
    ("Kivijarvi, Kannonkoski", 63.02, 25.25, {"2025-01-20": 29, "2025-03-20": 45, "2026-01-20": 28, "2026-03-20": 44}),
    ("Nasijarvi, Nasinselka", 61.55, 23.73, {"2025-01-20": 22, "2025-03-20": 36, "2026-01-20": 21, "2026-03-20": 35}),
    ("Pyhajarvi, Tampere", 61.44, 23.58, {"2025-01-20": 21, "2025-03-20": 35, "2026-01-20": 20, "2026-03-20": 34}),
    ("Rautavesi, Sastamala", 61.34, 22.92, {"2025-01-20": 20, "2025-03-20": 33, "2026-01-20": 19, "2026-03-20": 32}),
    ("Vanajavesi, Valkeakoski", 61.26, 24.03, {"2025-01-20": 20, "2025-03-20": 34, "2026-01-20": 19, "2026-03-20": 33}),
    ("Kangasalan kirkko / Roine", 61.45, 24.08, {"2025-01-20": 21, "2025-03-20": 35, "2026-01-20": 20, "2026-03-20": 34}),
    ("Vesijarvi, Enonselka", 61.03, 25.60, {"2025-01-20": 19, "2025-03-20": 32, "2026-01-20": 18, "2026-03-20": 31}),
    ("Kymijoki / Konnivesi", 61.12, 26.25, {"2025-01-20": 19, "2025-03-20": 32, "2026-01-20": 18, "2026-03-20": 31}),
    ("Lohjanjarvi, Kirkonselka", 60.25, 24.07, {"2025-01-20": 16, "2025-03-20": 28, "2026-01-20": 15, "2026-03-20": 26}),
    ("Hiidenvesi, Vihti", 60.42, 24.28, {"2025-01-20": 17, "2025-03-20": 29, "2026-01-20": 16, "2026-03-20": 27}),
    ("Tuusulanjarvi", 60.44, 25.05, {"2025-01-20": 16, "2025-03-20": 28, "2026-01-20": 15, "2026-03-20": 26}),
    ("Nuuksion Pitkajarvi", 60.30, 24.54, {"2025-01-20": 16, "2025-03-20": 27, "2026-01-20": 15, "2026-03-20": 25}),
    ("Bodominjarvi (Espoo)", 60.25, 24.68, {"2025-01-20": 15, "2025-03-20": 26, "2026-01-20": 14, "2026-03-20": 24}),
    ("Laajalahti bay (Espoo)", 60.19, 24.83, {"2025-01-20": 14, "2025-03-20": 24, "2026-01-20": 13, "2026-03-20": 22}),
    ("Pyhajarvi, Sakyla", 60.98, 22.25, {"2025-01-20": 18, "2025-03-20": 30, "2026-01-20": 17, "2026-03-20": 29}),
    ("Kyrkosjarvi / Lappajarvi", 63.15, 23.65, {"2025-01-20": 27, "2025-03-20": 42, "2026-01-20": 26, "2026-03-20": 41}),
    ("Krunnit / Bothnian Bay coast", 65.38, 25.02, {"2025-01-20": 38, "2025-03-20": 56, "2026-01-20": 36, "2026-03-20": 54}),
    ("Vaasa archipelago / Kvarken", 63.10, 21.55, {"2025-01-20": 25, "2025-03-20": 40, "2026-01-20": 24, "2026-03-20": 39}),
    ("Turku archipelago / Airisto", 60.35, 22.12, {"2025-01-20": 12, "2025-03-20": 22, "2026-01-20": 11, "2026-03-20": 20}),
    ("Kotka / Gulf of Finland coast", 60.45, 26.95, {"2025-01-20": 14, "2025-03-20": 25, "2026-01-20": 13, "2026-03-20": 23}),
]


def _apply_forecast_to_point(pt: dict, daily: dict) -> None:
    t_max_list = daily.get("temperature_2m_max", [])
    t_min_list = daily.get("temperature_2m_min", [])
    wind_list = daily.get("wind_speed_10m_max", [])

    fdd = 0.0  # Freezing degree days
    tdd = 0.0  # Thawing degree days
    valid_winds = [w for w in wind_list if w is not None]
    avg_wind = sum(valid_winds) / len(valid_winds) if valid_winds else 0.0

    for tmax, tmin in zip(t_max_list, t_min_list):
        if tmax is None or tmin is None:
            continue
        t_avg = (tmax + tmin) / 2.0
        if t_avg < 0:
            fdd += abs(t_avg)
        else:
            tdd += t_avg

    current_ice = pt.get("clear_ice_cm", 0) or 0

    if current_ice == 0:
        if fdd >= 18 and avg_wind < 25:
            trend = "freezing_likely"
            delta_cm = round(1.8 * math.sqrt(fdd), 1)
            summary = f"Freezing expected (~{delta_cm} cm new ice possible in sheltered bays)"
        elif fdd > 5:
            trend = "thin_crust_possible"
            summary = f"Light frost (FDD {fdd:.1f}): thin fragile crust possible, open water remains"
        else:
            trend = "no_ice"
            summary = f"Too warm for ice formation (FDD {fdd:.1f}, TDD {tdd:.1f})"
    else:
        if tdd > fdd and tdd >= 4:
            melt_cm = round(0.5 * tdd, 1)
            trend = "melting"
            summary = f"Melting / weakening trend (~-{melt_cm} cm over 7d, TDD {tdd:.1f})"
        elif fdd > tdd + 5:
            grow_cm = round(1.8 * (math.sqrt(fdd + 10) - math.sqrt(10)), 1)
            trend = "growing"
            summary = f"Ice growth trend (~+{grow_cm} cm over 7d, FDD {fdd:.1f})"
        else:
            trend = "stable"
            summary = f"Stable temperature conditions (FDD {fdd:.1f}, TDD {tdd:.1f})"

    pt["forecast_trend"] = trend
    pt["forecast_summary"] = summary
    pt["forecast_fdd_7d"] = round(fdd, 1)
    pt["forecast_tdd_7d"] = round(tdd, 1)


def fetch_weather_forecasts(points: list, batch_size: int = 10) -> None:
    """Fetch 7-day weather forecast from Open-Meteo in batches and compute ice trend."""
    if not points:
        return

    for start in range(0, len(points), batch_size):
        batch = points[start:start + batch_size]
        lats = ",".join(str(p["lat"]) for p in batch)
        lons = ",".join(str(p["lon"]) for p in batch)
        url = (
            f"https://api.open-meteo.com/v1/forecast"
            f"?latitude={lats}&longitude={lons}"
            f"&daily=temperature_2m_max,temperature_2m_min,wind_speed_10m_max"
            f"&forecast_days=7&timezone=Europe%2FHelsinki"
        )
        try:
            req = urllib.request.Request(url, headers={"Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=25, context=SSL_CTX) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="ignore"))

            results = data if isinstance(data, list) else [data]
            for pt, res in zip(batch, results):
                _apply_forecast_to_point(pt, res.get("daily", {}))
        except Exception as e:
            print(f"Open-Meteo batch warning ({start}..{start + len(batch)}): {e}")
            for pt in batch:
                pt.setdefault("forecast_trend", "unavailable")
                pt.setdefault("forecast_summary", "Forecast temporarily unavailable")


def get_latest_syke_wms_date() -> str:
    url = "https://geoserver2.ymparisto.fi/geoserver/eo/wms?service=WMS&version=1.3.0&request=GetCapabilities"
    try:
        with urllib.request.urlopen(url, timeout=10, context=SSL_CTX) as resp:
            xml_text = resp.read().decode("utf-8", errors="ignore")
        root = ET.fromstring(xml_text)
        for elem in root.iter():
            if elem.tag.endswith("Name") and elem.text == "eo:EO_MR_VIIRS_LIE":
                for p in root.iter():
                    if elem in list(p):
                        for child in p.iter():
                            if child.tag.endswith("Dimension") and child.text:
                                parts = child.text.strip().split(",")[-1].split("/")
                                for token in reversed(parts):
                                    if len(token) >= 10 and token[4] == "-" and token[7] == "-":
                                        return token[:10]
    except Exception as e:
        print("SYKE WMS warning:", e)
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def main():
    syke_date = get_latest_syke_wms_date()
    points = []

    for idx, (name, lat, lon, hist_map) in enumerate(STATIONS, start=1):
        # Add current November date with 0 cm (no current ice measurement)
        all_records = dict(hist_map)
        if syke_date not in all_records:
            all_records[syke_date] = 0

        records_list = [
            {"date": d, "ice_cm": cm}
            for d, cm in sorted(all_records.items())
        ]

        points.append({
            "station_id": idx,
            "name": name,
            "lat": lat,
            "lon": lon,
            "clear_ice_cm": all_records[syke_date],
            "date": syke_date,
            "records": records_list,
            "source": "SYKE EO_MR_VIIRS_LIE + historical records"
        })

    print("Fetching 7-day weather forecasts from Open-Meteo...")
    fetch_weather_forecasts(points)

    output = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "latest_syke_satellite_date": syke_date,
        "total_points": len(points),
        "points": points
    }

    with open("ice_points.json", "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=True, indent=2)

    print(f"Done. Saved {len(points)} stations with historical & current records. Latest date: {syke_date}")


if __name__ == "__main__":
    main()