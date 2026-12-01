"""
로컬 배차 경로 솔버 (OR-Tools).
실행: uvicorn main:app --reload --port 8000
"""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from vrp import solve_cvrp, solve_respecting_assignments

app = FastAPI(title="Dispatch OR-Tools Solver", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://192.168.0.87:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class LatLng(BaseModel):
    lat: float
    lng: float


class StopIn(BaseModel):
    id: str
    lat: float
    lng: float
    demand: float = Field(1.0, description="적재 수요 (PLT)")
    title: str | None = None
    vehicleId: str | None = Field(
        None, description="보드에서 배정된 차량 ID (유지 모드에서 사용)"
    )


class VehicleIn(BaseModel):
    id: str
    name: str | None = None
    capacity: float = Field(8.0, description="차량 용량 (PLT)")


class SolveRequest(BaseModel):
    depot: LatLng
    stops: list[StopIn]
    vehicles: list[VehicleIn]
    avgSpeedKmh: float = 40.0
    timeLimitSec: int = 5
    # 보드 차량 배정 유지 후 차량별 순서만 최적화
    respectAssignments: bool = True
    # 카카오 등 외부에서 만든 행렬 ([depot]+stops 순서). 없으면 Haversine.
    timeMatrixSec: list[list[int]] | None = None
    distanceMatrixKm: list[list[float]] | None = None
    matrixNote: str | None = None


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/solve")
def solve(body: SolveRequest) -> dict[str, Any]:
    stops = [s.model_dump() for s in body.stops]
    vehicles = [v.model_dump() for v in body.vehicles]
    depot = (body.depot.lat, body.depot.lng)
    common = dict(
        depot=depot,
        stops=stops,
        vehicles=vehicles,
        avg_speed_kmh=body.avgSpeedKmh,
        time_limit_sec=body.timeLimitSec,
        time_matrix_sec=body.timeMatrixSec,
        distance_matrix_km=body.distanceMatrixKm,
        matrix_note=body.matrixNote,
    )
    if body.respectAssignments:
        return solve_respecting_assignments(**common)
    return solve_cvrp(**common)
