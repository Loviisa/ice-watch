async function loadIcePointsFromJson(url = "./ice_points.json") {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Failed to load ice JSON");
  const data = await res.json();

  (data.points || []).forEach(pt => {
    const el = document.createElement("div");
    el.className = "pin";
    el.style.background = "#0b57d0";
    el.style.borderStyle = "solid";

    new maplibregl.Marker({ element: el })
      .setLngLat([pt.lon, pt.lat])
      .setPopup(new maplibregl.Popup({ offset: 14 }).setHTML(
        `<strong>${pt.name || "Ice observation"}</strong><br>` +
        `Clear ice: <strong>${pt.clear_ice_cm ?? "?"} cm</strong> | Snow: ${pt.snow_cm ?? "?"} cm<br>` +
        `Date: ${pt.date || "n/a"}<br>` +
        `<em>Indicative point data only; check local conditions.</em>`
      ))
      .addTo(map);
  });
}

function initIcePoints() {
  loadIcePointsFromJson().catch(err => console.warn(err));
}

if (typeof map !== "undefined") {
  if (map.loaded()) {
    initIcePoints();
  } else {
    map.on("load", initIcePoints);
  }
}