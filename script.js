const $ = id => document.getElementById(id);
$("current-date").textContent = new Date().toLocaleDateString(undefined, {
  weekday: "short", year: "numeric", month: "short", day: "numeric"
});

const map = L.map("map").setView([20.5937, 78.9629], 5);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: "&copy; OpenStreetMap contributors"
}).addTo(map);
const markerLayer = L.layerGroup().addTo(map);
let mapCentered = false;
let currentDetections = [];

const chart = new Chart($("severity-chart"), {
  type: "doughnut",
  data: {
    labels: ["High", "Medium", "Low", "Unclassified"],
    datasets: [{
      data: [0, 0, 0, 0],
      backgroundColor: ["#ff647c", "#ffbd59", "#45e0a0", "#52627e"],
      borderColor: "#0d1422",
      borderWidth: 4,
      hoverOffset: 7
    }]
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    cutout: "68%",
    plugins: {
      legend: { position: "bottom", labels: { color: "#9aabc5", padding: 18, usePointStyle: true, pointStyle: "circle", font: { size: 10 } } }
    }
  }
});

function safe(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}
function formatTime(value) {
  if (!value) return "Unknown";
  const date = new Date(value);
  return isNaN(date.getTime()) ? safe(value) : date.toLocaleString();
}
function severityClass(value) {
  const key = String(value || "Unclassified").toLowerCase();
  if (key === "high") return "severity-high";
  if (key === "medium") return "severity-medium";
  if (key === "low") return "severity-low";
  return "severity-unclassified";
}
function severityCounts(items) {
  const counts = { High: 0, Medium: 0, Low: 0, Unclassified: 0 };
  items.forEach(item => {
    const label = String(item.severity || "Unclassified").toLowerCase();
    if (label === "high") counts.High++;
    else if (label === "medium") counts.Medium++;
    else if (label === "low") counts.Low++;
    else counts.Unclassified++;
  });
  return counts;
}
function renderMap(items) {
  markerLayer.clearLayers();
  const valid = [];
  items.forEach(item => {
    const lat = Number(item.latitude), lon = Number(item.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    valid.push(item);
    const sev = String(item.severity || "Unclassified").toLowerCase();
    const color = sev === "high" ? "#ff647c" : sev === "medium" ? "#ffbd59" : sev === "low" ? "#45e0a0" : "#9b7bff";
    L.circleMarker([lat, lon], { radius: 8, color, fillColor: color, fillOpacity: .85, weight: 2 })
      .bindPopup(`<b>RoadSense hazard</b><br>Severity: ${safe(item.severity || "Unclassified")}<br>Latitude: ${lat.toFixed(6)}<br>Longitude: ${lon.toFixed(6)}<br>Distance: ${safe(item.distance_cm ?? "N/A")} cm<br>Time: ${safe(formatTime(item.timestamp))}`)
      .addTo(markerLayer);
  });
  $("map-count").textContent = `${valid.length} plotted locations`;
  $("located-count").textContent = valid.length;
  if (valid.length && !mapCentered) {
    const latest = valid[valid.length - 1];
    map.setView([Number(latest.latitude), Number(latest.longitude)], 14);
    mapCentered = true;
  }
}
function renderTable(items) {
  const tbody = $("detection-table");
  if (!items.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-state">No detections received yet — waiting for ESP32 data.</td></tr>';
    $("history-count").textContent = "0 records";
    return;
  }
  tbody.innerHTML = items.slice().reverse().slice(0, 100).map(item => {
    const sev = item.severity || "Unclassified";
    return `<tr>
      <td>#${safe(item.id)}</td><td>${safe(formatTime(item.timestamp))}</td>
      <td>${Number(item.latitude).toFixed(6)}</td><td>${Number(item.longitude).toFixed(6)}</td>
      <td><span class="severity-pill ${severityClass(sev)}">${safe(sev.toUpperCase())}</span></td>
    </tr>`;
  }).join("");
  $("history-count").textContent = `${items.length} records`;
}
function renderStats(data, items) {
  $("total-potholes").textContent = data.total_potholes ?? 0;
  $("today-potholes").textContent = data.today_potholes ?? 0;
  $("gps-status").textContent = data.gps_active ? "ACTIVE" : "WAITING";
  $("device-card-status").textContent = data.device_online ? "ONLINE" : "OFFLINE";
  $("device-status").textContent = data.device_online ? "ONLINE" : "OFFLINE";
  $("connection-status").textContent = data.device_online ? "ESP32 signal detected" : "Awaiting ESP32 signal";
  const counts = severityCounts(items);
  chart.data.datasets[0].data = [counts.High, counts.Medium, counts.Low, counts.Unclassified];
  chart.update();
  $("high-count").textContent = counts.High;
}
async function refreshDashboard() {
  try {
    const response = await fetch("/api/data", { cache: "no-store" });
    if (!response.ok) throw new Error("API response failed");
    const data = await response.json();
    currentDetections = data.detections || [];
    renderStats(data, currentDetections);
    renderMap(currentDetections);
    renderTable(currentDetections);
  } catch (error) {
    $("connection-status").textContent = "Dashboard API unavailable";
    console.error(error);
  }
}
$("download-report").addEventListener("click", () => {
  const columns = ["id", "timestamp", "latitude", "longitude", "severity", "distance_cm"];
  const csv = [columns.join(","), ...currentDetections.slice().reverse().map(item =>
    columns.map(key => `"${String(item[key] ?? "").replace(/"/g, '""')}"`).join(",")
  )].join("\r\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `RoadSense_Report_${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
});
refreshDashboard();
setInterval(refreshDashboard, 3000);
