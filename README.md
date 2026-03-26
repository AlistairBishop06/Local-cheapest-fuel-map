# Fuel cheapest-nearby web app (Fuel Map UK)

Small FastAPI app that:

- Uses your browser location (or manual coordinates)
- Queries Fuel Map UK’s data (via server-side proxy calls)
- Shows the **cheapest nearby station** for **unleaded** and **diesel**
- Shows basic stats and a “top N” list per fuel
- Lets you adjust search radius and result count

## Run locally (Windows / PowerShell)

Create a venv and install deps:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

Start the server:

```powershell
uvicorn app:app --reload --port 8000
```

Open `http://127.0.0.1:8000/`.

## API

- `GET /api/cheapest?lat=...&lng=...&radius_km=10&fuels=E10,B7S&limit=5`

Fuel codes supported in the dataset commonly include:

- `E10`: Unleaded
- `E5`: Super Unleaded
- `B7S`: Diesel
- `B7P`: Premium Diesel

