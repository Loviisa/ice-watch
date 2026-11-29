let cachedIcePoints = [];
let activeMarkers = [];
let waterFillActive = false;
const originalWaterPaints = new Map();
const mockIceUsers = [
  { name: "Demo user A", initials: "A", place: "Näsijärvi", lon: 23.78, lat: 61.55 },
  { name: "Demo user B", initials: "B", place: "Pyhäjärvi", lon: 23.68, lat: 61.48 },
  { name: "Demo user C", initials: "C", place: "Päijänne", lon: 25.55, lat: 61.78 },
  { name: "Demo user D", initials: "D", place: "Vesijärvi", lon: 25.62, lat: 61.03 }
];
let mockUserMarkers = [];
let showMockUsers = false;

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

function buildIceZonesGeoJson(selectedDateStr) {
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
    },
    hasIce: iceRings.length > 0
  };
}

function findFirstSymbolLayerId(layers) {
  for (const layer of layers) {
    if (layer.type === "symbol") return layer.id;
  }
  return undefined;
}

function applyWaterFillMode(selectedDateStr) {
  if (typeof map === "undefined" || !map.isStyleLoaded()) return;

  const style = map.getStyle();
  if (!style || !Array.isArray(style.layers)) return;

  ["ice-water-white-overlay", "ice-water-dark-overlay"].forEach(id => {
    if (map.getLayer(id)) map.removeLayer(id);
  });
  ["ice-zones-white-src", "ice-zones-dark-src"].forEach(id => {
    if (map.getSource(id)) map.removeSource(id);
  });

  if (!waterFillActive) {
    originalWaterPaints.forEach((saved, layerId) => {
      if (!map.getLayer(layerId)) return;
      if (saved.type === "fill") {
        map.setPaintProperty(layerId, "fill-color", saved.color);
        if (saved.opacity !== undefined) map.setPaintProperty(layerId, "fill-opacity", saved.opacity);
      } else if (saved.type === "line") {
        map.setPaintProperty(layerId, "line-color", saved.color);
      } else if (saved.type === "background") {
        map.setPaintProperty(layerId, "background-color", saved.color);
      }
    });
    return;
  }

  // Проверяем, есть ли на выбранную дату измерения льда (> 0 см)
  const hasMeasuredIce = cachedIcePoints.some(pt => {
    const resolved = resolveMeasurementForDate(pt, selectedDateStr);
    return (resolved.ice_cm ?? 0) > 0;
  });

  // Если есть замеры льда — озёра/реки заливаем белым (#ffffff), если льда нет (0 cm) — тёмным (#1e293b)
  const waterColor = hasMeasuredIce ? "#ffffff" : "#1e293b";

  style.layers.forEach(layer => {
    const idLower = (layer.id || "").toLowerCase();
    const srcLower = (layer["source-layer"] || "").toLowerCase();
    const isWater =
      idLower.includes("water") ||
      idLower.includes("lake") ||
      idLower.includes("river") ||
      idLower.includes("vesi") ||
      srcLower.includes("water");

    if (!originalWaterPaints.has(layer.id)) {
      if (layer.type === "fill") {
        originalWaterPaints.set(layer.id, {
          type: "fill",
          color: map.getPaintProperty(layer.id, "fill-color"),
          opacity: map.getPaintProperty(layer.id, "fill-opacity")
        });
      } else if (layer.type === "line") {
        originalWaterPaints.set(layer.id, {
          type: "line",
          color: map.getPaintProperty(layer.id, "line-color")
        });
      } else if (layer.type === "background") {
        originalWaterPaints.set(layer.id, {
          type: "background",
          color: map.getPaintProperty(layer.id, "background-color")
        });
      }
    }

    if (layer.type === "background") {
      map.setPaintProperty(layer.id, "background-color", hasMeasuredIce ? "#94a3b8" : "#cbd5e1");
    } else if (isWater && layer.type === "fill") {
      map.setPaintProperty(layer.id, "fill-color", waterColor);
      map.setPaintProperty(layer.id, "fill-opacity", 1);
    } else if (isWater && layer.type === "line") {
      map.setPaintProperty(layer.id, "line-color", waterColor);
    }
  });

  map.addSource("ice-zones-dark-src", { type: "geojson", data: zones.noIceMultiPolygon });
  map.addSource("ice-zones-white-src", { type: "geojson", data: zones.iceMultiPolygon });

  map.addLayer({
    id: "ice-water-dark-overlay",
    type: "fill",
    source: "ice-zones-dark-src",
    paint: {
      "fill-color": "#1e293b",
      "fill-opacity": 0.55
    }
  }, beforeSymbolId);

  map.addLayer({
    id: "ice-water-white-overlay",
    type: "fill",
    source: "ice-zones-white-src",
    paint: {
      "fill-color": "#ffffff",
      "fill-opacity": 0.9,
      "fill-outline-color": "#0f172a"
    }
  }, beforeSymbolId);
}

function renderIceMarkers(selectedDateStr) {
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
      .addTo(map);

    activeMarkers.push(marker);
  });
}

function renderMockIceUsers(selectedDateStr) {
  mockUserMarkers.forEach(marker => marker.remove());
  mockUserMarkers = [];

  const button = document.getElementById("mockUsersBtn");
  const status = document.getElementById("mockUsersStatus");
  const demoDate = selectedDateStr === "2025-04-04";
  if (!demoDate) showMockUsers = false;

  if (button) {
    button.disabled = !demoDate;
    button.setAttribute("aria-pressed", String(showMockUsers));
    button.textContent = showMockUsers ? "Hide other users" : "Show other users";
  }
  if (status) {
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
    element.setAttribute("aria-label", `${user.name}, mock location on ${user.place}`);

    const marker = new maplibregl.Marker({ element, anchor: "center" })
      .setLngLat([user.lon, user.lat])
      .setPopup(new maplibregl.Popup({ offset: 18, closeButton: false })
        .setText(`${user.name} · on the ice · ${user.place} · mock location`))
      .addTo(map);
    mockUserMarkers.push(marker);
  });
}

async function loadIcePointsFromJson(url = "./ice_points.json") {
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
      btn.addEventListener("click", () => setTimeout(() => renderIceMarkers(getActiveDate()), 50));
    }
  });

  const waterFillBtn = document.getElementById("waterFillBtn");
  if (waterFillBtn) {
    waterFillBtn.addEventListener("click", () => {
      waterFillActive = !waterFillActive;
      waterFillBtn.setAttribute("aria-pressed", String(waterFillActive));
      waterFillBtn.textContent = waterFillActive
        ? "Reset water colors"
        : "Fill lakes & rivers by ice";
      renderIceMarkers(getActiveDate());
    });
  }

  map.on("style.load", () => {
    originalWaterPaints.clear();
    setTimeout(() => applyWaterFillMode(getActiveDate()), 60);
  });
}

function initIcePoints() {
  loadIcePointsFromJson().catch(err => console.warn(err));
}

if (typeof map !== "undefined") {
  if (map.loaded()) initIcePoints();
  else map.on("load", initIcePoints);
}