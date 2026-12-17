"""Independent verification of the TypeScript graph algorithms using NetworkX.

For every lane returned by POST /api/routes/optimize this script recomputes the
optimal path cost with networkx.shortest_path_length (Dijkstra) on the network
returned by GET /api/routes and compares it with the application's result.

Usage (app running on localhost:3000):
    pip install -r requirements.txt
    python tools/networkx_crosscheck.py [http://localhost:3000]
"""
import json
import sys
import urllib.request

import networkx as nx

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3000"
WEIGHT = {"distance": "distanceKm", "cost": "costPerTonne", "time": "transitHours"}


def get(path):
    with urllib.request.urlopen(BASE + path) as r:
        return json.load(r)


def post(path, body):
    req = urllib.request.Request(BASE + path, json.dumps(body).encode(), {"content-type": "application/json"})
    with urllib.request.urlopen(req) as r:
        return json.load(r)


def main():
    net = get("/api/routes")
    g = nx.MultiDiGraph()
    for n in net["nodes"]:
        g.add_node(n["key"], type=n["type"])
    for r in net["routes"]:
        g.add_edge(r["from"]["key"], r["to"]["key"], key=r["id"], distanceKm=r["distanceKm"],
                   costPerTonne=r["costPerTonne"], transitHours=r["transitHours"])

    failures = 0
    checked = 0
    for objective, attr in WEIGHT.items():
        res = post("/api/routes/optimize", {"objective": objective, "persist": False})
        for lane in res["lanes"]:
            w_key = f"W:{lane['warehouseId']}"
            t_key = f"T:{lane['destinationId']}"
            # destinations are end points only: drop every other destination from the graph
            sub = g.copy()
            sub.remove_nodes_from([k for k, d in g.nodes(data=True) if d["type"] == "destination" and k != t_key])
            expected = nx.shortest_path_length(sub, w_key, t_key, weight=attr)
            m = lane["optimized"]
            actual = {"distance": m["distanceKm"], "cost": m["costPerTonne"], "time": m["hours"]}[objective]
            checked += 1
            if abs(expected - actual) > 0.05:
                failures += 1
                print(f"MISMATCH {objective} {lane['warehouseCode']}>{lane['destinationCode']}: networkx={expected:.2f} app={actual:.2f}")
    print(f"Checked {checked} lane/objective pairs against NetworkX: {failures} mismatches")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
