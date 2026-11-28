import json
import copernicusmarine

ds = copernicusmarine.open_dataset(
    dataset_id="SEAICE_BAL_SEAICE_L4_NRT_OBSERVATIONS_011_011",
    minimum_longitude=24.2,
    maximum_longitude=25.2,
    minimum_latitude=59.9,
    maximum_latitude=60.3,
)

# Pick the latest timestamp and convert non-empty grid cells to JSON
latest = ds.isel(time=-1)
df = latest.to_dataframe().reset_index().dropna(how="all", subset=[v for v in latest.data_vars])

payload = {
    "source": "Copernicus Marine (SEAICE_BAL_SEAICE_L4_NRT_OBSERVATIONS_011_011)",
    "records": json.loads(df.head(500).to_json(orient="records", date_format="iso")),
}

with open("ice_snapshot.json", "w", encoding="utf-8") as f:
    json.dump(payload, f, indent=2)