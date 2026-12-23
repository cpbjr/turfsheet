#!/usr/bin/env python3
"""One read call for a spray turn: library, templates, staff, weather, optional last application.

Runs as the Old Tom user; reads SUPABASE_URL and SUPABASE_SERVICE_KEY from
~/.hermes/.env. Read-only. Prints one compact JSON object.
"""
import argparse
import datetime as dt
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

ENV = Path.home() / ".hermes" / ".env"
BOISE = ZoneInfo("America/Boise")
WEATHER_URL = (
    "https://api.open-meteo.com/v1/forecast?latitude=43.671829&longitude=-116.367059"
    "&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,"
    "weather_code&timezone=America%2FBoise&temperature_unit=fahrenheit&wind_speed_unit=mph"
)
WMO = {
    0: "Clear", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast",
    45: "Fog", 48: "Depositing rime fog",
    51: "Light drizzle", 53: "Drizzle", 55: "Dense drizzle",
    56: "Freezing drizzle", 57: "Freezing drizzle",
    61: "Light rain", 63: "Rain", 65: "Heavy rain",
    66: "Freezing rain", 67: "Freezing rain",
    71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
    80: "Light rain showers", 81: "Rain showers", 82: "Violent rain showers",
    85: "Snow showers", 86: "Heavy snow showers",
    95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Thunderstorm with hail",
}
COMPASS = ("N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
           "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW")

LIB_COLS = ["id", "name", "type", "rei_hours", "epa_registration", "active_ingredient",
            "manufacturer", "default_rate", "rate_unit", "is_active", "notes"]


def load_env():
    if not ENV.exists():
        return
    for line in ENV.read_text().splitlines():
        line = line.strip()
        if line.startswith("export "):
            line = line[len("export "):].strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def get_json(url, headers=None, timeout=20):
    req = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


def supabase_get(base, key, path, params=None):
    url = f"{base}/rest/v1/{path}"
    if params:
        url += "?" + urllib.parse.urlencode(params)
    headers = {
        "apikey": key,
        "Authorization": "Bearer " + key,
        "Accept-Profile": "turfsheet",
    }
    try:
        return get_json(url, headers)
    except urllib.error.HTTPError as e:
        try:
            body = e.read().decode("utf-8", "replace")
        except Exception:
            body = ""
        print(f"{path}: HTTP {e.code} {body}".rstrip(), file=sys.stderr)
        sys.exit(1)
    except (urllib.error.URLError, TimeoutError) as e:
        print(f"{path}: {e}".rstrip(), file=sys.stderr)
        sys.exit(1)


def compass(deg):
    try:
        return COMPASS[int((float(deg) % 360) / 22.5 + 0.5) % 16]
    except (TypeError, ValueError):
        return None


def brief(out):
    """Compact view for the model: columnar rows, no warnings text."""
    b = {
        "now": out["now"],
        "library_cols": LIB_COLS,
        "library": [[p.get(c) for c in LIB_COLS] for p in out["library"]],
        "staff_cols": ["id", "name", "role", "telegram_id"],
        "staff": [[s.get("id"), s.get("name"), s.get("role"), s.get("telegram_id")] for s in out["staff"]],
        "template_cols": ["id", "name", "tank_size_gal", "carrier_rate", "products"],
        "templates": [[t.get("id"), t.get("name"), t.get("tank_size_gal"), t.get("carrier_rate"),
                       t.get("products")] for t in out["templates"]],
    }
    if "last_application" in out:
        a = out["last_application"]
        b["last_application_cols"] = ["date", "area", "method",
                                      "lines: [line, product, amount_per_tank, rate, rate_unit, rei]"]
        b["last_application"] = None if a is None else [
            a.get("application_date"), a.get("area_applied"), a.get("method"),
            [[l.get("line_number"), l.get("product_name"), l.get("amount_per_tank"),
              l.get("application_rate"), l.get("rate_unit"), l.get("rei_hours")]
             for l in sorted(a.get("pesticide_application_products") or [],
                             key=lambda l: l.get("line_number") or 0)]]
    if "weather" in out:
        b["weather"] = out["weather"]
    return b


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--area", default="", help="substring of area_applied, used by --last")
    ap.add_argument("--last", action="store_true",
                    help="add last_application: the latest record on --area, any date, with its lines")
    ap.add_argument("--brief", action="store_true", help="compact columnar output, no warnings text")
    ap.add_argument("--no-weather", action="store_true")
    args = ap.parse_args()

    if args.last and not args.area:
        ap.error("--last needs --area")

    load_env()
    base = (os.environ.get("SUPABASE_URL") or "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_KEY") or ""
    if not base or not key:
        sys.exit("SUPABASE_URL and SUPABASE_SERVICE_KEY must be in ~/.hermes/.env")

    now = dt.datetime.now(BOISE)
    out = {"now": now.isoformat(timespec="seconds")}

    lib = supabase_get(base, key, "chemical_products", {
        "select": "id,name,type,rei_hours,epa_registration,default_rate,rate_unit,"
                  "manufacturer,active_ingredient,is_active,warnings,notes",
        "order": "name",
    })
    out["library"] = lib

    staff = supabase_get(base, key, "staff", {
        "select": "id,name,role,telegram_id",
        "order": "id",
    })
    out["staff"] = staff

    if args.last:
        rows = supabase_get(base, key, "pesticide_applications", {
            "select": "id,application_date,area_applied,method,"
                      "holes,surfaces,acres,gallons_mixed,gallons_sprayed,tank_count,"
                      "pesticide_application_products(line_number,product_name,amount_per_tank,"
                      "application_rate,rate_unit,rei_hours,epa_registration_number,"
                      "product_id,total_used,total_used_unit)",
            "area_applied": f"ilike.*{args.area}*",
            "order": "application_date.desc,id.desc",
            "limit": "1",
        })
        out["last_application"] = rows[0] if rows else None

    out["templates"] = supabase_get(base, key, "spray_mix_templates", {
        "select": "id,name,tank_size_gal,gallons_per_acre,carrier_rate,products",
        "order": "id",
    })

    if not args.no_weather:
        try:
            w = get_json(WEATHER_URL)
            c = w.get("current") or {}
            out["weather"] = {
                "temperature_f": c.get("temperature_2m"),
                "humidity_pct": c.get("relative_humidity_2m"),
                "wind_speed_mph": c.get("wind_speed_10m"),
                "wind_direction": compass(c.get("wind_direction_10m")),
                "wind_degrees": c.get("wind_direction_10m"),
                "conditions": WMO.get(c.get("weather_code"), f"code {c.get('weather_code')}"),
                "as_of": c.get("time"),
            }
        except Exception as e:  # weather must not break the lookup
            out["weather"] = {"error": str(e)}

    print(json.dumps(brief(out) if args.brief else out, separators=(",", ":"), ensure_ascii=False))


if __name__ == "__main__":
    main()