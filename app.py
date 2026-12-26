from flask import Flask, jsonify, request, send_from_directory
from pathlib import Path
import sqlite3
import datetime
import time
import os

app = Flask(__name__)
BASE_DIR = Path(__file__).resolve().parent
DATABASE = BASE_DIR / "potholes.db"
last_device_seen = 0


def get_db():
    db = sqlite3.connect(DATABASE)
    db.row_factory = sqlite3.Row
    return db


def initialize_database():
    db = get_db()
    db.execute("""
        CREATE TABLE IF NOT EXISTS detections (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            latitude REAL NOT NULL,
            longitude REAL NOT NULL,
            distance_cm REAL,
            severity TEXT NOT NULL DEFAULT 'Unclassified',
            timestamp TEXT NOT NULL
        )
    """)
    # Add severity to a database created by the earlier dashboard version.
    columns = [row["name"] for row in db.execute("PRAGMA table_info(detections)")]
    if "severity" not in columns:
        db.execute("ALTER TABLE detections ADD COLUMN severity TEXT NOT NULL DEFAULT 'Unclassified'")
    db.commit()
    db.close()


initialize_database()


@app.route("/")
def home():
    return send_from_directory(BASE_DIR, "index.html")


@app.route("/<path:filename>")
def frontend_files(filename):
    if filename in {"style.css", "script.js"}:
        return send_from_directory(BASE_DIR, filename)
    return "Not found", 404


@app.route("/api/detections", methods=["POST"])
def receive_detection():
    global last_device_seen
    data = request.get_json(silent=True) or {}

    lat = data.get("latitude", data.get("lat"))
    lon = data.get("longitude", data.get("lon", data.get("lng")))
    if lat is None or lon is None:
        return jsonify(status="error", message="latitude and longitude are required"), 400

    try:
        lat, lon = float(lat), float(lon)
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError("Coordinates out of range")
        distance = data.get("distance_cm")
        distance = float(distance) if distance is not None else None
    except (ValueError, TypeError):
        return jsonify(status="error", message="Invalid coordinates or distance"), 400

    severity = str(data.get("severity", "Unclassified")).strip()[:40] or "Unclassified"
    timestamp = data.get("timestamp") or datetime.datetime.now().astimezone().isoformat(timespec="seconds")

    db = get_db()
    cur = db.execute(
        "INSERT INTO detections (latitude, longitude, distance_cm, severity, timestamp) VALUES (?, ?, ?, ?, ?)",
        (lat, lon, distance, severity, timestamp)
    )
    db.commit()
    new_id = cur.lastrowid
    db.close()
    last_device_seen = time.time()

    return jsonify(status="success", message="Detection saved", id=new_id), 201


@app.route("/api/device/heartbeat", methods=["POST"])
def heartbeat():
    global last_device_seen
    last_device_seen = time.time()
    return jsonify(status="success", message="Heartbeat received")


@app.route("/api/data")
def dashboard_data():
    db = get_db()
    total = db.execute("SELECT COUNT(*) FROM detections").fetchone()[0]
    today = datetime.date.today().isoformat()
    today_total = db.execute(
        "SELECT COUNT(*) FROM detections WHERE timestamp LIKE ?", (today + "%",)
    ).fetchone()[0]
    rows = db.execute("""
        SELECT id, latitude, longitude, distance_cm, severity, timestamp
        FROM detections ORDER BY id DESC LIMIT 100
    """).fetchall()
    db.close()

    detections = [dict(row) for row in reversed(rows)]
    gps_active = bool(detections)
    device_online = last_device_seen > 0 and time.time() - last_device_seen < 60

    return jsonify(
        total_potholes=total,
        today_potholes=today_total,
        gps_active=gps_active,
        device_online=device_online,
        detections=detections
    )


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=False)
