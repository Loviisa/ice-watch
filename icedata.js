const HYDROLOGY_API = "https://rajapinnat.ymparisto.fi/api/Hydrologiarajapinta/1.1/odata";
const OBSERVATION_WINDOW_DAYS = 90;
const RECENT_MARKER_DAYS = 30;
const ICE_MEASUREMENT_TYPES = {
  37: "Snow depth",
  41: "Total ice thickness",
  112: "Slush thickness",
  113: "Clear (black) ice thickness",
  114: "Water layer thickness"
};
const WEAK_ICE_CODE = 43;

function coordinateFromDms(value) {
  const match = /^(\d{2})(\d{2})(\d{2})$/.exec(String(value || "").trim());
  if (!match) return null;

  const degrees = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (minutes >= 60 || seconds >= 60) return null;
  return degrees + minutes / 60 + seconds / 3600;
}

function dateAgeInDays(date) {
  const parts = date.split("-").map(Number);
  const timestamp = Date.UTC(parts[0], parts[1] - 1, parts[2]);
  return Math.max(0, Math.floor((Date.now() - timestamp) / 86400000));
}

function formatObservationDate(date) {
  return new Date(date + "T00:00:00").toLocaleDateString();
}

async function fetchRecentIceMeasurements() {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() - OBSERVATION_WINDOW_DAYS);
  const startDate = start.toISOString().slice(0, 10);
  const typeFilter = Object.keys(ICE_MEASUREMENT_TYPES)
    .map(id => "Lippu_Id eq " + id)
    .concat("Lippu_Id eq " + WEAK_ICE_CODE)
    .join(" or ");
  const url = new URL(HYDROLOGY_API + "/Jaanpaksuus");
  url.searchParams.set("$filter", "Aika ge datetime'" + startDate + "T00:00:00' and (" + typeFilter + ")");
  url.searchParams.set("$orderby", "Aika desc");
  url.searchParams.set("$top", "1000");
  url.searchParams.set("$expand", "Paikka");

  const rows = [];
  let nextUrl = url.toString();
  let pageCount = 0;
  while (nextUrl) {
    if (pageCount >= 10) throw new Error("SYKE returned too many pages of recent measurements.");
    pageCount++;

    const response = await fetch(nextUrl, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("SYKE API request failed with status " + response.status + ".");
    const data = await response.json();
    if (!Array.isArray(data.value)) throw new Error("SYKE API returned an unexpected response.");

    rows.push(...data.value);
    nextUrl = data["odata.nextLink"] || data.__next || null;
  }
  return rows;
}

function groupMeasurementsByStation(rows) {
  const stations = new Map();
  rows.forEach(row => {
    const place = row.Paikka;
    const measurementType = ICE_MEASUREMENT_TYPES[row.Lippu_Id];
    const isWeakIce = Number(row.Lippu_Id) === WEAK_ICE_CODE;
    const value = Number(row.Arvo);
    const date = String(row.Aika || "").slice(0, 10);
    if (!place || (!measurementType && !isWeakIce) ||
        (!isWeakIce && !Number.isFinite(value)) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;

    const lat = coordinateFromDms(place.KoordLat);
    const lon = coordinateFromDms(place.KoordLong);
    if (lat === null || lon === null || lat > 90 || lon > 180) return;

    let station = stations.get(row.Paikka_Id);
    if (!station) {
      station = {
        id: row.Paikka_Id,
        place: place,
        lat: lat,
        lon: lon,
        measurements: {}
      };
      stations.set(row.Paikka_Id, station);
    }

    if (isWeakIce) {
      if (!station.weakIceDate || date > station.weakIceDate) station.weakIceDate = date;
      return;
    }

    const existing = station.measurements[measurementType];
    if (!existing || date > existing.date) {
      station.measurements[measurementType] = { value: value, date: date };
    }
  });
  return Array.from(stations.values());
}

function createMeasurementPopup(station) {
  const content = document.createElement("div");
  const title = document.createElement("strong");
  title.textContent = station.place.JarviNimi || station.place.Nimi || "Ice measurement station";
  content.appendChild(title);

  if (station.place.Nimi && station.place.Nimi !== title.textContent) {
    const stationName = document.createElement("div");
    stationName.textContent = station.place.Nimi.trim();
    content.appendChild(stationName);
  }

  Object.keys(ICE_MEASUREMENT_TYPES).forEach(id => {
    const label = ICE_MEASUREMENT_TYPES[id];
    const measurement = station.measurements[label];
    if (!measurement) return;
    const line = document.createElement("div");
    line.textContent = label + ": " + measurement.value + " cm (" +
      formatObservationDate(measurement.date) + ")";
    content.appendChild(line);
  });

  if (station.weakIceDate) {
    const weakIce = document.createElement("div");
    weakIce.textContent = "Weak ice observed; too weak to measure (" +
      formatObservationDate(station.weakIceDate) + ").";
    content.appendChild(weakIce);
  }

  const note = document.createElement("em");
  note.textContent = "Point measurement only; conditions can vary across the lake.";
  content.appendChild(note);
  return content;
}

function addMeasurementMarker(station) {
  const measurementDates = Object.values(station.measurements)
    .map(measurement => measurement.date);
  if (station.weakIceDate) measurementDates.push(station.weakIceDate);
  const latestDate = measurementDates.sort().pop();
  const age = dateAgeInDays(latestDate);
  const markerElement = document.createElement("div");
  markerElement.className = "pin";
  markerElement.style.backgroundColor = age <= RECENT_MARKER_DAYS ? "#0b57d0" : "#737373";
  markerElement.style.borderStyle = "solid";
  markerElement.title = (station.place.JarviNimi || station.place.Nimi || "Ice measurement") +
    " — observed " + formatObservationDate(latestDate);
  markerElement.setAttribute("aria-label", markerElement.title);

  new maplibregl.Marker({ element: markerElement })
    .setLngLat([station.lon, station.lat])
    .setPopup(new maplibregl.Popup({ offset: 14 }).setDOMContent(createMeasurementPopup(station)))
    .addTo(map);
  return latestDate;
}

function fitMapToStations(stations) {
  const bounds = new maplibregl.LngLatBounds();
  stations.forEach(station => bounds.extend([station.lon, station.lat]));
  if (stations.length === 1) {
    map.easeTo({ center: [stations[0].lon, stations[0].lat], zoom: 7 });
    return;
  }
  map.fitBounds(bounds, { padding: 48, maxZoom: 7 });
}

async function initIceMeasurements() {
  const status = document.getElementById("iceObservationStatus");
  try {
    const rows = await fetchRecentIceMeasurements();
    const stations = groupMeasurementsByStation(rows);
    if (stations.length === 0) {
      status.textContent = rows.length === 0
        ? "No SYKE ice measurements were recorded in the last " + OBSERVATION_WINDOW_DAYS + " days."
        : "SYKE returned recent measurements, but station coordinates were unavailable.";
      if (rows.length > 0) console.error("Recent SYKE measurements had no usable station coordinates.");
      return;
    }

    let latestDate = "";
    stations.forEach(station => {
      const date = addMeasurementMarker(station);
      if (date > latestDate) latestDate = date;
    });
    fitMapToStations(stations);
    status.textContent = "SYKE measurements at " + stations.length + " stations. Latest: " +
      formatObservationDate(latestDate) + ". Blue pins are up to " + RECENT_MARKER_DAYS +
      " days old; gray pins are older (within " + OBSERVATION_WINDOW_DAYS + " days).";
  } catch (error) {
    status.textContent = "Could not load SYKE ice measurements. Please try again later.";
    console.error("Could not load recent SYKE ice measurements:", error);
  }
}

if (typeof map !== "undefined") {
  if (map.loaded()) {
    initIceMeasurements();
  } else {
    map.on("load", initIceMeasurements);
  }
}