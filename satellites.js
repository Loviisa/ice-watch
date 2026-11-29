import * as satellite from "https://cdn.jsdelivr.net/npm/satellite.js@7.2.0/+esm";

const map = window.iceWatchMap;
const toggle = document.getElementById("satelliteToggle");
const info = document.getElementById("satelliteInfo");
const status = document.getElementById("satelliteStatus");
const legend = document.getElementById("satelliteLegend");
const cacheKey = "iceWatchSatelliteFeeds-v1";
const cacheDurationMs = 2 * 60 * 60 * 1000;
const sourceId = "satellite-positions";
const layerId = "satellite-position-points";
const feedUrls = {
  copernicus: "https://celestrak.org/NORAD/elements/gp.php?NAME=Sentinel&FORMAT=CSV",
  galileo: "https://celestrak.org/NORAD/elements/gp.php?GROUP=galileo&FORMAT=CSV"
};
const numericFields = new Set([
  "MEAN_MOTION", "ECCENTRICITY", "INCLINATION", "RA_OF_ASC_NODE",
  "ARG_OF_PERICENTER", "MEAN_ANOMALY", "EPHEMERIS_TYPE",
  "NORAD_CAT_ID", "ELEMENT_SET_NO", "REV_AT_EPOCH", "BSTAR",
  "MEAN_MOTION_DOT", "MEAN_MOTION_DDOT"
]);

let orbitRecords = [];
let fetchedAt = 0;
let layerVisible = false;
let positionTimer = null;
let feedRefreshTimer = null;
let pendingFeedRequest = null;
let cacheWarning = "";
let skippedRecords = 0;

function parseCsvRow(line) {
  const values = [];
  let value = "";
  let quoted = false;

  for (let i = 0; i < line.length; i += 1) {
    const character = line[i];
    if (quoted) {
      if (character === '"' && line[i + 1] === '"') {
        value += '"';
        i += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        value += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      values.push(value);
      value = "";
    } else {
      value += character;
    }
  }
  values.push(value);
  return values;
}

function parseOmmCsv(csv) {
  const lines = csv.trim().split(/\r?\n/);
  if (lines.length < 2) throw new Error("The orbital data feed was empty.");

  const headers = parseCsvRow(lines.shift());
  if (!headers.includes("OBJECT_NAME") || !headers.includes("EPOCH")) {
    throw new Error("The orbital data feed had an unexpected format.");
  }

  return lines.filter(line => line.trim()).map(line => {
    const values = parseCsvRow(line);
    return Object.fromEntries(headers.map((header, index) => [
      header,
      numericFields.has(header) ? Number(values[index]) : values[index]
    ]));
  });
}

function normalizeEpoch(epoch) {
  return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(epoch) ? epoch : `${epoch}Z`;
}

function readCachedFeeds() {
  try {
    const value = localStorage.getItem(cacheKey);
    if (!value) return null;

    const cache = JSON.parse(value);
    const age = Date.now() - cache.fetchedAt;
    if (
      Number.isFinite(cache.fetchedAt) &&
      age >= 0 &&
      age < cacheDurationMs &&
      typeof cache.copernicusCsv === "string" &&
      typeof cache.galileoCsv === "string"
    ) {
      return cache;
    }
  } catch (error) {
    console.warn("Could not read the cached satellite feeds.", error);
    cacheWarning = "This browser could not read its local orbital-data cache.";
  }
  return null;
}

async function fetchFeed(url) {
  const response = await fetch(url, { headers: { Accept: "text/csv" } });
  if (!response.ok) throw new Error(`Orbital data request failed (${response.status}).`);
  return response.text();
}

async function loadFeeds() {
  const cached = readCachedFeeds();
  if (cached) return cached;
  if (pendingFeedRequest) return pendingFeedRequest;

  pendingFeedRequest = Promise.all([
    fetchFeed(feedUrls.copernicus),
    fetchFeed(feedUrls.galileo)
  ]).then(([copernicusCsv, galileoCsv]) => {
    const cache = { fetchedAt: Date.now(), copernicusCsv, galileoCsv };

    try {
      localStorage.setItem(cacheKey, JSON.stringify(cache));
    } catch (error) {
      console.warn("Could not cache the satellite feeds in this browser.", error);
      cacheWarning = "Local caching is unavailable; a later visit may download the feeds again.";
    }
    return cache;
  });

  try {
    return await pendingFeedRequest;
  } finally {
    pendingFeedRequest = null;
  }
}

function createOrbitRecords(cache) {
  const feedRecords = [
    ...parseOmmCsv(cache.copernicusCsv)
      .filter(record => record.OBJECT_NAME.startsWith("SENTINEL-") && record.OBJECT_NAME !== "SENTINEL-1B")
      .map(record => ({ record, program: "Copernicus" })),
    ...parseOmmCsv(cache.galileoCsv)
      .map(record => ({ record, program: "Galileo" }))
  ];

  skippedRecords = 0;
  orbitRecords = feedRecords.flatMap(({ record, program }) => {
    try {
      const epoch = normalizeEpoch(record.EPOCH);
      const satrec = satellite.json2satrec({ ...record, EPOCH: epoch });
      return [{
        name: record.OBJECT_NAME,
        program,
        epoch,
        satrec
      }];
    } catch (error) {
      console.warn(`Could not initialize orbital data for ${record.OBJECT_NAME}.`, error);
      skippedRecords += 1;
      return [];
    }
  });
  fetchedAt = cache.fetchedAt;
}

function ensureLayer() {
  if (!window.iceWatchMapStyleLoaded) return false;
  if (!map.getSource(sourceId)) {
    map.addSource(sourceId, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] }
    });
  }
  if (!map.getLayer(layerId)) {
    map.addLayer({
      id: layerId,
      type: "circle",
      source: sourceId,
      paint: {
        "circle-radius": 6,
        "circle-color": [
          "match", ["get", "program"],
          "Copernicus", "#d97732",
          "Galileo", "#3478a8",
          "#52665b"
        ],
        "circle-stroke-width": 1.5,
        "circle-stroke-color": "#ffffff",
        "circle-opacity": 0.95
      }
    });
  }
  map.setLayoutProperty(layerId, "visibility", "visible");
  return true;
}

function toDegrees(radians) {
  return radians * 180 / Math.PI;
}

function updatePositions() {
  if (!layerVisible || !ensureLayer()) return;

  const now = new Date();
  const gmst = satellite.gstime(now);
  const features = [];
  let failedPositions = 0;

  orbitRecords.forEach(record => {
    const propagated = satellite.propagate(record.satrec, now);
    if (!propagated || !propagated.position) {
      failedPositions += 1;
      return;
    }

    const geodetic = satellite.eciToGeodetic(propagated.position, gmst);
    const latitude = toDegrees(geodetic.latitude);
    const longitude = ((toDegrees(geodetic.longitude) + 540) % 360) - 180;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(geodetic.height)) {
      failedPositions += 1;
      return;
    }

    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [longitude, latitude] },
      properties: {
        name: record.name,
        program: record.program,
        altitudeKm: Math.round(geodetic.height),
        epoch: record.epoch,
        latitude,
        longitude
      }
    });
  });

  map.getSource(sourceId).setData({ type: "FeatureCollection", features });
  if (failedPositions > 0) {
    status.textContent = `${features.length} positions shown; ${failedPositions} could not be calculated from the available orbital data.`;
  } else {
    updateStatus();
  }
}

function updateStatus() {
  const copernicusCount = orbitRecords.filter(record => record.program === "Copernicus").length;
  const galileoCount = orbitRecords.length - copernicusCount;
  const updated = new Date(fetchedAt).toLocaleString();
  const skippedText = skippedRecords > 0 ? ` ${skippedRecords} records were skipped.` : "";
  const cacheText = cacheWarning ? ` ${cacheWarning}` : "";
  status.textContent =
    `Showing ${copernicusCount} Copernicus and ${galileoCount} Galileo satellites. ` +
    `Orbital data fetched ${updated}.${skippedText}${cacheText}`;
}

function scheduleFeedRefresh(delayMs) {
  if (feedRefreshTimer !== null) clearTimeout(feedRefreshTimer);
  if (!layerVisible) return;

  const delay = delayMs ??
    Math.max(5000, cacheDurationMs - (Date.now() - fetchedAt) + 5000);
  feedRefreshTimer = setTimeout(async () => {
    feedRefreshTimer = null;
    if (!layerVisible) return;

    status.textContent = "Refreshing public orbital data…";
    let nextRefreshDelay;
    try {
      const cache = await loadFeeds();
      createOrbitRecords(cache);
      if (layerVisible) updatePositions();
      nextRefreshDelay = Math.max(5000, cacheDurationMs - (Date.now() - fetchedAt) + 5000);
    } catch (error) {
      console.error("Could not refresh satellite orbital data.", error);
      status.textContent =
        `Orbital-data refresh failed; positions still use data fetched ${new Date(fetchedAt).toLocaleString()}. ${error.message}`;
      nextRefreshDelay = cacheDurationMs + 5000;
    } finally {
      if (layerVisible) scheduleFeedRefresh(nextRefreshDelay);
    }
  }, delay);
}

function makePopup(properties) {
  const content = document.createElement("div");
  content.className = "satellite-popup";

  const title = document.createElement("strong");
  title.textContent = properties.name;
  content.append(title);

  const program = document.createElement("div");
  program.textContent = properties.program;
  content.append(program);

  const position = document.createElement("div");
  position.textContent =
    `Ground position: ${properties.latitude.toFixed(2)}°, ${properties.longitude.toFixed(2)}°`;
  content.append(position);

  const altitude = document.createElement("div");
  altitude.textContent = `Estimated altitude: ${properties.altitudeKm.toLocaleString()} km`;
  content.append(altitude);

  const epoch = document.createElement("small");
  epoch.textContent = `Orbital data epoch: ${new Date(properties.epoch).toLocaleString()}`;
  content.append(epoch);
  return content;
}

map.on("style.load", () => {
  if (layerVisible && ensureLayer()) updatePositions();
});

map.on("click", event => {
  if (!map.getLayer(layerId)) return;
  const [feature] = map.queryRenderedFeatures(event.point, { layers: [layerId] });
  if (!feature) return;

  new maplibregl.Popup({ offset: 10 })
    .setLngLat(feature.geometry.coordinates)
    .setDOMContent(makePopup(feature.properties))
    .addTo(map);
});

map.on("mousemove", event => {
  if (!map.getLayer(layerId)) return;
  const [feature] = map.queryRenderedFeatures(event.point, { layers: [layerId] });
  map.getCanvas().style.cursor = feature ? "pointer" : "";
});

toggle.addEventListener("click", async () => {
  if (layerVisible) {
    layerVisible = false;
    if (positionTimer !== null) clearInterval(positionTimer);
    positionTimer = null;
    if (feedRefreshTimer !== null) clearTimeout(feedRefreshTimer);
    feedRefreshTimer = null;
    if (map.getLayer(layerId)) map.setLayoutProperty(layerId, "visibility", "none");
    toggle.setAttribute("aria-pressed", "false");
    toggle.textContent = "Show Copernicus & Galileo";
    info.hidden = true;
    legend.hidden = true;
    status.textContent = "Satellite positions are off.";
    return;
  }

  toggle.disabled = true;
  info.hidden = false;
  status.textContent = "Loading public orbital data…";
  try {
    const cache = await loadFeeds();
    createOrbitRecords(cache);
    if (!window.iceWatchMapStyleLoaded) {
      await new Promise(resolve => map.once("style.load", resolve));
    }
    layerVisible = true;
    if (!ensureLayer()) throw new Error("The map is not ready to display satellite positions.");
    toggle.setAttribute("aria-pressed", "true");
    toggle.textContent = "Hide satellite positions";
    legend.hidden = false;
    updatePositions();
    positionTimer = setInterval(updatePositions, 5000);
    scheduleFeedRefresh();
  } catch (error) {
    console.error("Could not display satellite positions.", error);
    status.textContent = `Could not load satellite positions: ${error.message}`;
    layerVisible = false;
    toggle.setAttribute("aria-pressed", "false");
    toggle.textContent = "Show Copernicus & Galileo";
    info.hidden = false;
    legend.hidden = true;
  } finally {
    toggle.disabled = false;
  }
});
