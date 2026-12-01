"""
용량 제약 VRP (CVRP).
이동시간은 외부 행렬(카카오 도로)이 있으면 그것을 쓰고,
없으면 Haversine 직선거리 ÷ 평균속도로 근사.
"""

from __future__ import annotations

import math
from typing import Any

from ortools.constraint_solver import pywrapcp, routing_enums_pb2


def haversine_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lng1 = a
    lat2, lng2 = b
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlng = math.radians(lng2 - lng1)
    h = math.sin(dlat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlng / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(h)))


def build_time_matrix_sec(
    points: list[tuple[float, float]],
    avg_speed_kmh: float,
) -> list[list[int]]:
    speed = max(avg_speed_kmh, 1.0)
    n = len(points)
    matrix: list[list[int]] = [[0] * n for _ in range(n)]
    for i in range(n):
        for j in range(n):
            if i == j:
                continue
            km = haversine_km(points[i], points[j])
            sec = int(round((km * 1.3 / speed) * 3600))
            matrix[i][j] = max(sec, 1)
    return matrix


def build_distance_matrix_km(points: list[tuple[float, float]]) -> list[list[float]]:
    n = len(points)
    matrix: list[list[float]] = [[0.0] * n for _ in range(n)]
    for i in range(n):
        for j in range(n):
            if i == j:
                continue
            matrix[i][j] = round(haversine_km(points[i], points[j]) * 1.3, 1)
    return matrix


def _submatrix(full: list[list[Any]], indices: list[int]) -> list[list[Any]]:
    return [[full[i][j] for j in indices] for i in indices]


def solve_cvrp(
    *,
    depot: tuple[float, float],
    stops: list[dict[str, Any]],
    vehicles: list[dict[str, Any]],
    avg_speed_kmh: float = 40.0,
    time_limit_sec: int = 5,
    time_matrix_sec: list[list[int]] | None = None,
    distance_matrix_km: list[list[float]] | None = None,
    matrix_note: str | None = None,
) -> dict[str, Any]:
    if not stops:
        return {
            "ok": True,
            "note": "납품지가 없어 경로를 계산하지 않았습니다.",
            "routes": [],
            "unassigned": [],
            "matrixNote": matrix_note or "haversine×1.3 / avg_speed",
        }
    if not vehicles:
        return {
            "ok": False,
            "note": "사용 가능한 차량이 없습니다.",
            "routes": [],
            "unassigned": [s["id"] for s in stops],
            "matrixNote": matrix_note or "haversine×1.3 / avg_speed",
        }

    scale = 10
    points = [depot] + [(float(s["lat"]), float(s["lng"])) for s in stops]
    demands = [0] + [max(1, int(round(float(s.get("demand", 1)) * scale))) for s in stops]
    capacities = [max(1, int(round(float(v.get("capacity", 8)) * scale))) for v in vehicles]

    n = len(points)
    if (
        time_matrix_sec is not None
        and len(time_matrix_sec) == n
        and all(len(row) == n for row in time_matrix_sec)
    ):
        time_matrix = [[int(max(0, v)) for v in row] for row in time_matrix_sec]
        for i in range(n):
            for j in range(n):
                if i != j and time_matrix[i][j] <= 0:
                    time_matrix[i][j] = 1
        used_note = matrix_note or "external time matrix"
    else:
        time_matrix = build_time_matrix_sec(points, avg_speed_kmh)
        used_note = matrix_note or f"haversine×1.3 / {avg_speed_kmh}km/h"

    if (
        distance_matrix_km is not None
        and len(distance_matrix_km) == n
        and all(len(row) == n for row in distance_matrix_km)
    ):
        dist_matrix = distance_matrix_km
    else:
        dist_matrix = build_distance_matrix_km(points)

    manager = pywrapcp.RoutingIndexManager(len(points), len(vehicles), 0)
    routing = pywrapcp.RoutingModel(manager)

    def time_callback(from_index: int, to_index: int) -> int:
        frm = manager.IndexToNode(from_index)
        to = manager.IndexToNode(to_index)
        return time_matrix[frm][to]

    transit_id = routing.RegisterTransitCallback(time_callback)
    routing.SetArcCostEvaluatorOfAllVehicles(transit_id)

    def demand_callback(from_index: int) -> int:
        return demands[manager.IndexToNode(from_index)]

    demand_id = routing.RegisterUnaryTransitCallback(demand_callback)
    routing.AddDimensionWithVehicleCapacity(
        demand_id,
        0,
        capacities,
        True,
        "Capacity",
    )

    params = pywrapcp.DefaultRoutingSearchParameters()
    params.first_solution_strategy = (
        routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    )
    params.local_search_metaheuristic = (
        routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    )
    params.time_limit.FromSeconds(max(1, time_limit_sec))

    solution = routing.SolveWithParameters(params)
    if solution is None:
        return {
            "ok": False,
            "note": "실행 가능 해를 찾지 못했습니다. 적재(PLT) 합이 차량 용량을 넘는지 확인하세요.",
            "routes": [],
            "unassigned": [s["id"] for s in stops],
            "matrixNote": used_note,
        }

    routes: list[dict[str, Any]] = []
    assigned: set[str] = set()

    for vehicle_idx, vehicle in enumerate(vehicles):
        index = routing.Start(vehicle_idx)
        ordered_ids: list[str] = []
        titles: list[str] = []
        load_scaled = 0
        distance_km = 0.0
        time_sec = 0

        while not routing.IsEnd(index):
            node = manager.IndexToNode(index)
            if node > 0:
                stop = stops[node - 1]
                ordered_ids.append(stop["id"])
                titles.append(stop.get("title") or stop["id"])
                load_scaled += demands[node]
                assigned.add(stop["id"])
            prev_index = index
            index = solution.Value(routing.NextVar(index))
            prev_node = manager.IndexToNode(prev_index)
            next_node = manager.IndexToNode(index)
            time_sec += time_matrix[prev_node][next_node]
            distance_km += float(dist_matrix[prev_node][next_node])

        if not ordered_ids:
            continue

        routes.append(
            {
                "vehicleId": vehicle["id"],
                "vehicleName": vehicle.get("name") or vehicle["id"],
                "stopIds": ordered_ids,
                "titles": titles,
                "totalDistanceKm": round(distance_km, 1),
                "totalTimeMin": int(round(time_sec / 60)),
                "load": round(load_scaled / scale, 1),
                "capacity": round(capacities[vehicle_idx] / scale, 1),
            }
        )

    unassigned = [s["id"] for s in stops if s["id"] not in assigned]
    road = "도로" in (used_note or "") or "카카오" in (used_note or "")
    note = (
        "실행 가능 해입니다. 이동시간은 카카오 도로 길찾기 기준입니다."
        if road
        else "실행 가능 해입니다. 최적해 보장은 아니며, 이동시간은 직선거리 근사입니다."
    )
    return {
        "ok": True,
        "note": note,
        "routes": routes,
        "unassigned": unassigned,
        "matrixNote": used_note,
    }


def solve_respecting_assignments(
    *,
    depot: tuple[float, float],
    stops: list[dict[str, Any]],
    vehicles: list[dict[str, Any]],
    avg_speed_kmh: float = 40.0,
    time_limit_sec: int = 5,
    time_matrix_sec: list[list[int]] | None = None,
    distance_matrix_km: list[list[float]] | None = None,
    matrix_note: str | None = None,
) -> dict[str, Any]:
    """
    보드에서 이미 배정된 차량(vehicleId)을 유지하고,
    차량별로 방문 순서만 최적화한다.
    전체 행렬이 있으면 차량별 부분 행렬로 잘라 쓴다.
    """
    if not stops:
        return {
            "ok": True,
            "note": "납품지가 없어 경로를 계산하지 않았습니다.",
            "routes": [],
            "unassigned": [],
            "matrixNote": matrix_note or "haversine×1.3 / avg_speed · 차량 배정 유지",
        }

    vehicle_by_id = {str(v["id"]): v for v in vehicles}
    grouped: dict[str, list[dict[str, Any]]] = {}
    unassigned: list[str] = []
    # 전체 stops 순서 = 행렬 인덱스 1..n (0=depot)
    index_by_id = {str(s["id"]): i + 1 for i, s in enumerate(stops)}

    for stop in stops:
        vid = stop.get("vehicleId")
        if not vid or str(vid) not in vehicle_by_id:
            unassigned.append(stop["id"])
            continue
        grouped.setdefault(str(vid), []).append(stop)

    routes: list[dict[str, Any]] = []
    notes: list[str] = []
    used_notes: list[str] = []

    for vid, group_stops in grouped.items():
        vehicle = vehicle_by_id[vid]
        sub_time = None
        sub_dist = None
        if time_matrix_sec is not None:
            indices = [0] + [index_by_id[str(s["id"])] for s in group_stops]
            if all(0 <= idx < len(time_matrix_sec) for idx in indices):
                sub_time = _submatrix(time_matrix_sec, indices)
                if distance_matrix_km is not None:
                    sub_dist = _submatrix(distance_matrix_km, indices)

        result = solve_cvrp(
            depot=depot,
            stops=group_stops,
            vehicles=[vehicle],
            avg_speed_kmh=avg_speed_kmh,
            time_limit_sec=max(1, time_limit_sec),
            time_matrix_sec=sub_time,
            distance_matrix_km=sub_dist,
            matrix_note=matrix_note,
        )
        if result.get("matrixNote"):
            used_notes.append(str(result["matrixNote"]))
        if not result.get("ok"):
            notes.append(f"{vehicle.get('name') or vid}: {result.get('note')}")
            unassigned.extend(result.get("unassigned") or [s["id"] for s in group_stops])
            continue
        routes.extend(result.get("routes") or [])
        unassigned.extend(result.get("unassigned") or [])

    ok = len(routes) > 0
    road = any("카카오" in n for n in used_notes)
    base_note = (
        "보드 차량 배정을 유지한 채 방문 순서만 제안합니다. "
        + ("이동시간은 카카오 도로 길찾기 기준입니다." if road else "이동시간은 직선거리 근사입니다.")
    )
    if notes:
        base_note = f"{base_note} ({'; '.join(notes)})"

    return {
        "ok": ok,
        "note": base_note if ok else (notes[0] if notes else "경로를 만들지 못했습니다."),
        "routes": routes,
        "unassigned": unassigned,
        "matrixNote": used_notes[0] if used_notes else (matrix_note or f"haversine×1.3 / {avg_speed_kmh}km/h · 차량 배정 유지"),
    }
