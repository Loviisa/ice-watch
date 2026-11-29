let cachedIcePoints = [];
let activeMarkers = [];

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
        isMeasured: true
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

function renderIceMarkers(selectedDateStr) {
  activeMarkers.forEach(m => m.remove());
  activeMarkers = [];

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
  const initialDate = (dateInput && dateInput.value) || data.latest_syke_satellite_date;
  renderIceMarkers(initialDate);

  if (dateInput) {
    dateInput.addEventListener("change", () => renderIceMarkers(dateInput.value));
  }

  ["demoBtn", "prevBtn"].forEach(id => {
    const btn = document.getElementById(id);
    if (btn && dateInput) {
      btn.addEventListener("click", () => setTimeout(() => renderIceMarkers(dateInput.value), 50));
    }
  });
}

function initIcePoints() {
  loadIcePointsFromJson().catch(err => console.warn(err));
}

if (typeof map !== "undefined") {
  if (map.loaded()) initIcePoints();
  else map.on("load", initIcePoints);
}