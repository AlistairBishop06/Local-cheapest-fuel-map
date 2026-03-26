const $ = (id) => document.getElementById(id);

function setStatus(msg, isError = false) {
  const el = $("status");
  el.textContent = msg || "";
  el.classList.toggle("status--error", !!isError);
}

function fmtPpl(x) {
  if (x === null || x === undefined) return "—";
  const n = Number(x);
  if (!Number.isFinite(n)) return "—";
  return `${n.toFixed(1)} ppl`;
}

function fmtKm(x) {
  if (x === null || x === undefined) return "—";
  const n = Number(x);
  if (!Number.isFinite(n)) return "—";
  return `${n.toFixed(2)} km`;
}

function escapeHtml(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function renderCheapest(containerId, block) {
  const el = $(containerId);
  if (!block || !block.cheapest) {
    el.innerHTML = `<div class="pill"><strong>No results</strong> <span>Try a bigger radius.</span></div>`;
    return;
  }

  const c = block.cheapest;
  const d = c.details || {};

  const name =
    d.trading_name ||
    d.brand_name ||
    c.brand ||
    `Station ${c.station_id}`;
  const address = d.address || `${c.town || ""}${c.town && c.county ? ", " : ""}${c.county || ""}`;
  const updated = d.last_updated || (Array.isArray(d.prices) ? d.prices[0]?.effective_timestamp : null);

  el.innerHTML = `
    <div class="headline">
      <div class="price">${fmtPpl(c.price_ppl)} <small>(${escapeHtml(c.fuel_code)})</small></div>
      <div class="pill"><strong>Distance</strong> <span>${fmtKm(c.distance_km)}</span></div>
      <div class="pill"><strong>Brand</strong> <span>${escapeHtml(c.brand || d.brand_name || "—")}</span></div>
    </div>
    <div class="kv">
      <div class="k">Station</div>
      <div class="v">${escapeHtml(name)}</div>
      <div class="k">Address</div>
      <div class="v">${escapeHtml(address || "—")}</div>
      <div class="k">Last updated</div>
      <div class="v">${escapeHtml(updated || "—")}</div>
      <div class="k">Coordinates</div>
      <div class="v">${escapeHtml(String(c.lat))}, ${escapeHtml(String(c.lng))}</div>
    </div>
  `;
}

function renderStats(containerId, block) {
  const el = $(containerId);
  const s = block?.stats;
  if (!s) {
    el.innerHTML = "";
    return;
  }
  el.innerHTML = `
    <div class="pill"><strong>Stations</strong> <span>${escapeHtml(String(s.stations_with_price ?? 0))}</span></div>
    <div class="pill"><strong>Min</strong> <span>${escapeHtml(fmtPpl(s.min_ppl))}</span></div>
    <div class="pill"><strong>Median</strong> <span>${escapeHtml(fmtPpl(s.median_ppl))}</span></div>
    <div class="pill"><strong>Max</strong> <span>${escapeHtml(fmtPpl(s.max_ppl))}</span></div>
  `;
}

function renderList(containerId, block) {
  const el = $(containerId);
  const top = block?.top || [];
  if (!top.length) {
    el.innerHTML = "";
    return;
  }
  el.innerHTML = top
    .map((x, idx) => {
      const title = x.brand || x.town || `Station ${x.station_id}`;
      const subtitle = `${x.town || "—"}${x.county ? `, ${x.county}` : ""}`;
      return `
        <div class="list-item">
          <div class="list-item__top">
            <div class="list-item__name">${escapeHtml(`${idx + 1}. ${title}`)}</div>
            <div class="pill"><strong>${escapeHtml(x.fuel_code)}</strong> <span>${escapeHtml(fmtPpl(x.price_ppl))}</span></div>
          </div>
          <div class="list-item__meta">
            <span><strong>Distance</strong> ${escapeHtml(fmtKm(x.distance_km))}</span>
            <span><strong>Where</strong> ${escapeHtml(subtitle)}</span>
            <span><strong>ID</strong> ${escapeHtml(String(x.station_id))}</span>
          </div>
        </div>
      `;
    })
    .join("");
}

async function runSearch() {
  const lat = Number($("lat").value);
  const lng = Number($("lng").value);
  const radius = Number($("radius").value || 10);
  const limit = Number($("limit").value || 5);
  const fuelUnleaded = $("fuelUnleaded").value;
  const fuelDiesel = $("fuelDiesel").value;

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    setStatus("Enter a valid latitude/longitude, or click “Use my location”.", true);
    return;
  }

  setStatus("Searching…");
  $("btnSearch").disabled = true;

  try {
    const qs = new URLSearchParams({
      lat: String(lat),
      lng: String(lng),
      radius_km: String(radius),
      fuels: `${fuelUnleaded},${fuelDiesel}`,
      limit: String(limit),
      include_station_details: "true",
    });
    const res = await fetch(`/api/cheapest?${qs.toString()}`);
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(txt || `HTTP ${res.status}`);
    }
    const data = await res.json();

    const unleadedBlock = data.results?.[fuelUnleaded];
    const dieselBlock = data.results?.[fuelDiesel];

    renderCheapest("unleadedCheapest", unleadedBlock);
    renderStats("unleadedStats", unleadedBlock);
    renderList("unleadedList", unleadedBlock);

    renderCheapest("dieselCheapest", dieselBlock);
    renderStats("dieselStats", dieselBlock);
    renderList("dieselList", dieselBlock);

    const count = data.counts?.stations_in_radius ?? 0;
    setStatus(`Found ${count} stations within ${radius} km. Updated via Fuel Map UK.`);
  } catch (e) {
    setStatus(`Search failed: ${e?.message || e}`, true);
  } finally {
    $("btnSearch").disabled = false;
  }
}

async function locate() {
  if (!navigator.geolocation) {
    setStatus("Geolocation isn’t available in this browser.", true);
    return;
  }
  setStatus("Requesting your location…");
  $("btnLocate").disabled = true;

  try {
    const pos = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 60000,
      });
    });
    $("lat").value = String(pos.coords.latitude);
    $("lng").value = String(pos.coords.longitude);
    setStatus("Location set. Click “Search” to fetch cheapest stations.");
  } catch (e) {
    setStatus(
      `Couldn’t get your location (${e?.message || e}). You can type coordinates manually.`,
      true
    );
  } finally {
    $("btnLocate").disabled = false;
  }
}

function resetUi() {
  $("radius").value = "10";
  $("limit").value = "5";
  $("fuelUnleaded").value = "E10";
  $("fuelDiesel").value = "B7S";
  $("lat").value = "";
  $("lng").value = "";
  $("unleadedCheapest").innerHTML = "";
  $("unleadedStats").innerHTML = "";
  $("unleadedList").innerHTML = "";
  $("dieselCheapest").innerHTML = "";
  $("dieselStats").innerHTML = "";
  $("dieselList").innerHTML = "";
  setStatus("");
}

$("btnLocate").addEventListener("click", () => locate());
$("btnSearch").addEventListener("click", () => runSearch());
$("btnReset").addEventListener("click", () => resetUi());

// Convenience: enter key triggers search when focus is in a field
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter") runSearch();
});

