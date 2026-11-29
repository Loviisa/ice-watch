let cachedIcePoints = [];
let activeMarkers = [];
let waterFillActive = false;
let waterFillManualOverride = false;
const originalWaterPaints = new Map();
const mockIceUsers = [
  { name: "Demo user A", initials: "A", place: "Näsijärvi", lon: 23.78, lat: 61.55, speedMetersPerSecond: 1 },
  { name: "Demo user B", initials: "B", place: "Pyhäjärvi", lon: 23.68, lat: 61.48, speedMetersPerSecond: 0.9 },
  { name: "Demo user C", initials: "C", place: "Päijänne", lon: 25.55, lat: 61.78, speedMetersPerSecond: 1 },
  { name: "Demo user D", initials: "D", place: "Vesijärvi", lon: 25.62, lat: 61.03, speedMetersPerSecond: 0.9 },
  { name: "Jaan", initials: "J", activity: "Kite surfing", place: "Gulf of Finland", lon: 26.4, lat: 60.1, speedMetersPerSecond: 1.3 },
  { name: "Kaisa", initials: "K", activity: "Skating", place: "Gulf of Finland", lon: 26.5, lat: 60.12, speedMetersPerSecond: 1.2 }
];
let mockUserMarkers = [];
let mockUserAnimationFrame = null;
let showMockUsers = false;
let demoButtonClicked = false;
const MOCK_USER_ROUTE_RADIUS_METERS = 180;

const hasBrowserDom = typeof window !== "undefined" && typeof document !== "undefined";

function getMapInstance() {
  if (typeof map !== "undefined") return map;
  if (hasBrowserDom && window.iceWatchMap) return window.iceWatchMap;
  return undefined;
}

function isNlsBaseActive() {
  if (typeof baseName !== "undefined" && baseName === "nls") return true;
  if (hasBrowserDom && window.iceWatchBaseName === "nls") return true;
  const activeMap = getMapInstance();
  if (!activeMap || !activeMap.isStyleLoaded()) return false;
  const style = activeMap.getStyle();
  if (!style || !Array.isArray(style.layers)) return false;
  return !style.layers.some(l => l.type === "raster" && l.id === "osm");
}

function syncWaterFillButtonUi() {
  if (!hasBrowserDom) return;
  const waterFillBtn = document.getElementById("waterFillBtn");
  const waterFillLegend = document.getElementById("waterFillLegend");

  if (waterFillBtn) {
    waterFillBtn.setAttribute("aria-pressed", String(waterFillActive));
    waterFillBtn.textContent = waterFillActive
      ? "Reset water & sea colors"
      : "Fill lakes, rivers & sea by ice";
  }

  if (waterFillLegend) {
    waterFillLegend.hidden = !waterFillActive;
  }
}

function applyDefaultFillForCurrentBase() {
  if (waterFillManualOverride) return;
  waterFillActive = isNlsBaseActive();
  syncWaterFillButtonUi();
}

function resolveMeasurementForDate(pt, selectedDateStr) {
  const recs = Array.isArray(pt.records) ? pt.records : [];
  if (!selectedDateStr || recs.length === 0) {
    const val = pt.clear_ice_cm ?? 0;
    return {
      ice_cm: val,
      date: pt.date || selectedDateStr || "n/a",
      isMeasured: val > 0
    };
  }

  let best = null;
  for (const r of recs) {
    if (r.date <= selectedDateStr) {
      best = r;
    }
  }

  if (best) {
    const diffDays = (Date.parse(selectedDateStr) - Date.parse(best.date)) / (1000 * 60 * 60 * 24);
    if (diffDays <= 45) {
      return {
        ice_cm: best.ice_cm,
        date: best.date,
        isMeasured: best.ice_cm > 0
      };
    }
  }

  return {
    ice_cm: 0,
    date: selectedDateStr,
    isMeasured: false
  };
}

function isCloudyPoint(pt, resolved) {
  if (pt.cloud === true || pt.is_cloudy === true) return true;
  if (typeof pt.cloud_cover === "number" && pt.cloud_cover >= 50) return true;
  if (typeof pt.status === "string" && pt.status.toLowerCase().includes("cloud")) return true;
  return !resolved.isMeasured;
}

function getIcePinClass(iceVal) {
  if (!iceVal || iceVal <= 0) return "ice-pin-none";
  if (iceVal < 10) return "ice-pin-thin";
  if (iceVal < 20) return "ice-pin-medium";
  return "ice-pin-thick";
}

function createCirclePolygon(lon, lat, radiusKm, steps = 32) {
  const coords = [];
  const dLat = radiusKm / 111.32;
  const dLon = radiusKm / (111.32 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * 2 * Math.PI;
    coords.push([lon + dLon * Math.cos(angle), lat + dLat * Math.sin(angle)]);
  }
  return coords;
}

function buildIceFillGeoJson(selectedDateStr) {
  const iceRings = [];
  const noIceRings = [];

  cachedIcePoints.forEach(pt => {
    const resolved = resolveMeasurementForDate(pt, selectedDateStr);
    const iceVal = resolved.ice_cm ?? 0;
    const ring = createCirclePolygon(pt.lon, pt.lat, 14);
    if (iceVal > 0) {
      iceRings.push(ring);
    } else {
      noIceRings.push(ring);
    }
  });

  return {
    iceMultiPolygon: {
      type: "Feature",
      geometry: {
        type: "MultiPolygon",
        coordinates: iceRings.map(r => [r])
      }
    },
    noIceMultiPolygon: {
      type: "Feature",
      geometry: {
        type: "MultiPolygon",
        coordinates: noIceRings.map(r => [r])
      }
    }
  };
}

function buildCloudHatchGeoJson(selectedDateStr) {
  const cloudRings = [];
  cachedIcePoints.forEach(pt => {
    const resolved = resolveMeasurementForDate(pt, selectedDateStr);
    if (isCloudyPoint(pt, resolved)) {
      cloudRings.push(createCirclePolygon(pt.lon, pt.lat, 16));
    }
  });

  return {
    type: "Feature",
    geometry: {
      type: "MultiPolygon",
      coordinates: cloudRings.map(r => [r])
    }
  };
}

function ensureCloudHatchPattern() {
  const activeMap = getMapInstance();
  if (!hasBrowserDom || !activeMap || !activeMap.isStyleLoaded()) return;
  if (activeMap.hasImage("cloud-hatch-pattern")) return;

  const size = 12;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = "rgba(15, 23, 42, 0.42)";
  ctx.lineWidth = 1.4;

  ctx.beginPath();
  ctx.moveTo(-size, size);
  ctx.lineTo(size * 2, -size);
  ctx.moveTo(0, size);
  ctx.lineTo(size, 0);
  ctx.moveTo(-size, size * 2);
  ctx.lineTo(size, 0);
  ctx.stroke();

  const imageData = ctx.getImageData(0, 0, size, size);
  activeMap.addImage("cloud-hatch-pattern", {
    width: size,
    height: size,
    data: new Uint8Array(imageData.data.buffer)
  });
}

function findFirstSymbolLayerId(layers) {
  for (const layer of layers) {
    if (layer.type === "symbol") return layer.id;
  }
  return undefined;
}

function applyWaterFillMode(selectedDateStr) {
  const activeMap = getMapInstance();
  if (!hasBrowserDom || !activeMap || !activeMap.isStyleLoaded()) return;

  syncWaterFillButtonUi();

  const style = activeMap.getStyle();
  if (!style || !Array.isArray(style.layers)) return;

  ["osm-ice-white-layer", "osm-ice-dark-layer", "cloud-hatch-layer"].forEach(id => {
    if (activeMap.getLayer(id)) activeMap.removeLayer(id);
  });
  ["osm-ice-white-src", "osm-ice-dark-src", "cloud-hatch-src"].forEach(id => {
    if (activeMap.getSource(id)) activeMap.removeSource(id);
  });

  if (!waterFillActive) {
    originalWaterPaints.forEach((saved, layerId) => {
      if (!activeMap.getLayer(layerId)) return;
      if (saved.type === "fill") {
        activeMap.setPaintProperty(layerId, "fill-color", saved.color);
        if (saved.opacity !== undefined) activeMap.setPaintProperty(layerId, "fill-opacity", saved.opacity);
      } else if (saved.type === "line") {
        activeMap.setPaintProperty(layerId, "line-color", saved.color);
      } else if (saved.type === "background") {
        activeMap.setPaintProperty(layerId, "background-color", saved.color);
      }
    });
    return;
  }

  const hasMeasuredIce = cachedIcePoints.some(pt => {
    const resolved = resolveMeasurementForDate(pt, selectedDateStr);
    return (resolved.ice_cm ?? 0) > 0;
  });

  const waterColor = hasMeasuredIce ? "#ffffff" : "#1e293b";
  const beforeSymbolId = findFirstSymbolLayerId(style.layers);

  style.layers.forEach(layer => {
    const idLower = (layer.id || "").toLowerCase();
    const srcLower = (layer["source-layer"] || "").toLowerCase();
    const isWater =
      idLower.includes("water") ||
      idLower.includes("lake") ||
      idLower.includes("river") ||
      idLower.includes("sea") ||
      idLower.includes("marine") ||
      idLower.includes("ocean") ||
      idLower.includes("vesi") ||
      srcLower.includes("water") ||
      srcLower.includes("marine");

    if (!originalWaterPaints.has(layer.id)) {
      if (layer.type === "fill") {
        originalWaterPaints.set(layer.id, {
          type: "fill",
          color: activeMap.getPaintProperty(layer.id, "fill-color"),
          opacity: activeMap.getPaintProperty(layer.id, "fill-opacity")
        });
      } else if (layer.type === "line") {
        originalWaterPaints.set(layer.id, {
          type: "line",
          color: activeMap.getPaintProperty(layer.id, "line-color")
        });
      } else if (layer.type === "background") {
        originalWaterPaints.set(layer.id, {
          type: "background",
          color: activeMap.getPaintProperty(layer.id, "background-color")
        });
      }
    }

    if (layer.type === "background") {
      activeMap.setPaintProperty(layer.id, "background-color", hasMeasuredIce ? "#94a3b8" : "#cbd5e1");
    } else if (isWater && layer.type === "fill") {
      activeMap.setPaintProperty(layer.id, "fill-color", waterColor);
      activeMap.setPaintProperty(layer.id, "fill-opacity", 1);
    } else if (isWater && layer.type === "line") {
      activeMap.setPaintProperty(layer.id, "line-color", waterColor);
    }
  });

  const isOsmRaster = style.layers.some(l => l.type === "raster" && l.id === "osm");
  if (isOsmRaster) {
    const fillZones = buildIceFillGeoJson(selectedDateStr);

    if (fillZones.noIceMultiPolygon.geometry.coordinates.length > 0) {
      activeMap.addSource("osm-ice-dark-src", { type: "geojson", data: fillZones.noIceMultiPolygon });
      activeMap.addLayer({
        id: "osm-ice-dark-layer",
        type: "fill",
        source: "osm-ice-dark-src",
        paint: {
          "fill-color": "#1e293b",
          "fill-opacity": 0.35
        }
      }, beforeSymbolId);
    }

    if (fillZones.iceMultiPolygon.geometry.coordinates.length > 0) {
      activeMap.addSource("osm-ice-white-src", { type: "geojson", data: fillZones.iceMultiPolygon });
      activeMap.addLayer({
        id: "osm-ice-white-layer",
        type: "fill",
        source: "osm-ice-white-src",
        paint: {
          "fill-color": "#ffffff",
          "fill-opacity": 0.65,
          "fill-outline-color": "#0f172a"
        }
      }, beforeSymbolId);
    }
  }

  ensureCloudHatchPattern();
  const cloudGeoJson = buildCloudHatchGeoJson(selectedDateStr);
  if (cloudGeoJson.geometry.coordinates.length > 0 && activeMap.hasImage("cloud-hatch-pattern")) {
    activeMap.addSource("cloud-hatch-src", { type: "geojson", data: cloudGeoJson });
    activeMap.addLayer({
      id: "cloud-hatch-layer",
      type: "fill",
      source: "cloud-hatch-src",
      paint: {
        "fill-pattern": "cloud-hatch-pattern",
        "fill-opacity": 0.75
      }
    }, beforeSymbolId);
  }
}

function renderIceMarkers(selectedDateStr) {
  const activeMap = getMapInstance();
  if (!hasBrowserDom || !activeMap) return;

  activeMarkers.forEach(m => m.remove());
  activeMarkers = [];

  renderMockIceUsers(selectedDateStr);
  applyWaterFillMode(selectedDateStr);

  cachedIcePoints.forEach(pt => {
    const resolved = resolveMeasurementForDate(pt, selectedDateStr);
    const iceVal = resolved.ice_cm ?? 0;

    const el = document.createElement("div");
    el.className = `ice-label-pin ${getIcePinClass(iceVal)}`;
    el.innerHTML = `<span class="ice-dot"></span><span>${iceVal} cm</span>`;

    const statusLine = resolved.isMeasured
      ? `Measured ice: <strong>${iceVal} cm</strong>`
      : `No recent measurement: <strong>0 cm</strong>`;

    const forecastLine = pt.forecast_summary
      ? `<div style="margin-top:4px; color:#0f172a; font-size:12px;">7-day forecast: <strong>${pt.forecast_summary}</strong></div>`
      : "";

    const marker = new maplibregl.Marker({ element: el, anchor: "center" })
      .setLngLat([pt.lon, pt.lat])
      .setPopup(new maplibregl.Popup({ offset: 14, closeButton: false }).setHTML(
        `<div style="font-family: system-ui, sans-serif; font-size: 13px; line-height: 1.4;">` +
        `<div style="font-weight: 700; color: #0f172a; margin-bottom: 2px;">${pt.name || "Station"}</div>` +
        `<div>${statusLine}</div>` +
        `<div style="color: #475569; font-size: 12px;">Date: ${resolved.date}</div>` +
        `${forecastLine}` +
        `</div>`
      ))
      .addTo(activeMap);

    activeMarkers.push(marker);
  });
}

function renderMockIceUsers(selectedDateStr) {
  const activeMap = getMapInstance();
  if (!hasBrowserDom || !activeMap) return;

  if (mockUserAnimationFrame !== null) {
    cancelAnimationFrame(mockUserAnimationFrame);
    mockUserAnimationFrame = null;
  }
  mockUserMarkers.forEach(({ marker }) => marker.remove());
  mockUserMarkers = [];

  const button = document.getElementById("mockUsersBtn");
  const status = document.getElementById("mockUsersStatus");
  const demoDate = selectedDateStr === "2025-04-04";
  if (!demoDate) showMockUsers = false;

  if (button) {
    button.hidden = !demoButtonClicked || !demoDate;
    button.disabled = !demoDate;
    button.setAttribute("aria-pressed", String(showMockUsers));
    button.textContent = showMockUsers ? "Hide other users" : "Show other users";
  }
  if (status) {
    status.hidden = !demoButtonClicked || !demoDate;
    status.textContent = demoDate
      ? showMockUsers
        ? `Showing ${mockIceUsers.length} mock user locations for 04.04.2025. These are sample locations, not real users.`
        : "Sample user locations are available for 04.04.2025 only."
      : "Mock locations are available only on 04.04.2025.";
  }

  if (!demoDate || !showMockUsers) return;

  mockIceUsers.forEach(user => {
    const element = document.createElement("div");
    element.className = "mock-user-pin";
    element.textContent = user.initials;
    element.setAttribute("role", "img");
    if (user.activity) {
      element.setAttribute("data-tooltip", `${user.name} · ${user.activity}`);
      element.setAttribute("tabindex", "0");
    }

    const marker = new maplibregl.Marker({ element, anchor: "center" })
      .setLngLat([user.lon, user.lat])
      .setPopup(new maplibregl.Popup({ offset: 18, closeButton: false })
        .setText(user.activity
          ? `${user.name} · ${user.activity}`
          : `${user.name} · on the ice · ${user.place} · mock location`))
      .addTo(activeMap);
    element.setAttribute("aria-label", `${user.name}${user.activity ? `, ${user.activity}` : ""}, mock location on ${user.place}`);
    mockUserMarkers.push({ marker, user });
  });

  const startedAt = performance.now();
  function animateMockUsers(timestamp) {
    const elapsedSeconds = (timestamp - startedAt) / 1000;
    mockUserMarkers.forEach(({ marker, user }) => {
      const angle = elapsedSeconds * user.speedMetersPerSecond / MOCK_USER_ROUTE_RADIUS_METERS;
      const eastwardOffset = MOCK_USER_ROUTE_RADIUS_METERS * Math.sin(angle);
      const longitudeOffset = eastwardOffset /
        (111320 * Math.cos(user.lat * Math.PI / 180));
      marker.setLngLat([user.lon + longitudeOffset, user.lat]);
    });
    mockUserAnimationFrame = requestAnimationFrame(animateMockUsers);
  }
  mockUserAnimationFrame = requestAnimationFrame(animateMockUsers);
}

async function loadIcePointsFromJson(url = "./ice_points.json") {
  if (!hasBrowserDom) return;
  const activeMap = getMapInstance();
  if (!activeMap) return;

  const res = await fetch(url);
  if (!res.ok) throw new Error("Failed to load ice JSON");
  const data = await res.json();
  cachedIcePoints = data.points || [];

  const syncInfo = document.getElementById("sykeSyncDate");
  if (syncInfo && data.latest_syke_satellite_date) {
    syncInfo.textContent = `Latest SYKE record: ${data.latest_syke_satellite_date} (${cachedIcePoints.length} stations)`;
  }

  const dateInput = document.getElementById("date");
  const getActiveDate = () => (dateInput && dateInput.value) || data.latest_syke_satellite_date;

  applyDefaultFillForCurrentBase();
  renderIceMarkers(getActiveDate());

  if (dateInput) {
    dateInput.addEventListener("change", () => renderIceMarkers(dateInput.value));
  }

  const mockUsersBtn = document.getElementById("mockUsersBtn");
  if (mockUsersBtn) {
    mockUsersBtn.addEventListener("click", () => {
      showMockUsers = !showMockUsers;
      renderIceMarkers(getActiveDate());
    });
  }

  ["demoBtn", "prevBtn"].forEach(id => {
    const btn = document.getElementById(id);
    if (btn) {
      btn.addEventListener("click", () => {
        if (id === "demoBtn") demoButtonClicked = true;
        setTimeout(() => renderIceMarkers(getActiveDate()), 50);
      });
    }
  });

  const waterFillBtn = document.getElementById("waterFillBtn");
  if (waterFillBtn) {
    waterFillBtn.addEventListener("click", () => {
      waterFillManualOverride = true;
      waterFillActive = !waterFillActive;
      syncWaterFillButtonUi();
      renderIceMarkers(getActiveDate());
    });
  }

  activeMap.on("style.load", () => {
    originalWaterPaints.clear();
    applyDefaultFillForCurrentBase();
    setTimeout(() => applyWaterFillMode(getActiveDate()), 60);
  });
}

function initIcePoints() {
  loadIcePointsFromJson().catch(err => console.warn(err));
}

if (typeof window !== "undefined") {
  window.resetWaterFillOverride = function resetWaterFillOverride() {
    waterFillManualOverride = false;
  };

  window.syncWaterFillByBaseMap = function syncWaterFillByBaseMap() {
    applyDefaultFillForCurrentBase();
    const dateInput = document.getElementById("date");
    const fallback = (dateInput && dateInput.dataset.defaultDate) || "";
    applyWaterFillMode((dateInput && dateInput.value) || fallback);
  };
}

const initialMap = getMapInstance();
if (hasBrowserDom && initialMap) {
  if (initialMap.loaded()) initIcePoints();
  else initialMap.on("load", initIcePoints);
}