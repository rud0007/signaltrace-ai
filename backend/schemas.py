"""
============================================================================
SignalTrace AI - Pydantic Request & Response Contracts
============================================================================
Defines validated API schemas including broad-market return context and
optional `force_regenerate` support on investigation reports.
"""

from typing import Dict, List, Optional
from pydantic import BaseModel


class StockSummary(BaseModel):
    symbol: str
    company_name: str
    sector_name: str
    sector_index_symbol: str
    latest_price: Optional[float] = None
    latest_return_pct: Optional[float] = None
    latest_z_score: Optional[float] = None
    latest_volume_ratio: Optional[float] = None
    anomaly_status: str = "Normal"


class PricePoint(BaseModel):
    date: str
    open: float
    high: float
    low: float
    close: float
    volume: int
    sector_close: Optional[float] = None


class AnomalyDetail(BaseModel):
    id: int
    symbol: str
    date: str
    price_change_pct: float
    price_z_score: float
    volume_ratio: float
    sector_change_pct: Optional[float] = None
    market_return_pct: Optional[float] = None
    relative_return_pct: float
    classification: str
    signal_tier: str
    ml_confirmed: Optional[bool] = False


class NewsItem(BaseModel):
    timestamp: str
    headline: str
    source: str
    url: str
    sentiment: str
    is_demo: bool = False


class EvidenceItem(BaseModel):
    timestamp: str
    event_type: str  # "quantitative_fact" | "news"
    title: str
    details: str
    source: Optional[str] = None
    url: Optional[str] = None
    sentiment: Optional[str] = None
    is_demo: bool = False
    # "direct" (names the company) | "market_context" | None for quantitative facts
    relevance: Optional[str] = None


class EvidenceResponse(BaseModel):
    anomaly_id: int
    symbol: str
    date: str
    events: List[EvidenceItem]  # company-specific news + the quantitative fact
    market_context: List[EvidenceItem] = []  # sector / broad-market stories, kept apart
    cutoff_timestamp: Optional[str] = None  # ISO-8601 with +05:30, set for replay cutoffs
    data_mode: Optional[Dict[str, str]] = None


class InvestigationRequest(BaseModel):
    anomaly_id: int
    force_regenerate: bool = False


class InvestigationResponse(BaseModel):
    anomaly_id: int
    report_markdown: str
    generation_mode: str  # "llm" | "fallback"
    created_at: str  # ISO-8601 UTC
    data_mode: Optional[Dict[str, str]] = None


class ReplayResponse(BaseModel):
    symbol: str
    as_of_date: str
    banner: str
    anomaly: Optional[AnomalyDetail] = None
    history: List[PricePoint]
    evidence: List[EvidenceItem]
    report_markdown: Optional[str] = None
    market_context: List[EvidenceItem] = []
    cutoff_timestamp: Optional[str] = None  # 15:30 IST on as_of_date, ISO-8601 +05:30
    data_mode: Optional[Dict[str, str]] = None


class SimilarEventItem(BaseModel):
    date: str
    return_pct: float
    z_score: float
    volume_ratio: float
    forward_5d_return_pct: float


class SimilarEventsResponse(BaseModel):
    anomaly_id: int
    symbol: str
    target_date: str
    matches: List[SimilarEventItem]
    avg_5d_forward_return_pct: Optional[float] = None


class PeerItem(BaseModel):
    symbol: str
    company_name: str
    is_subject: bool = False
    daily_return_pct: Optional[float] = None
    relative_gap_pct: Optional[float] = None
    volume_ratio: Optional[float] = None


class PeersResponse(BaseModel):
    anomaly_id: int
    symbol: str
    date: str
    sector_name: str
    sector_return_pct: Optional[float] = None
    market_return_pct: Optional[float] = None
    event_category: Optional[str] = None  # Company-specific | Sector-wide | Market-wide | Mixed / unconfirmed
    peer_median_return_pct: Optional[float] = None
    verdict: Optional[str] = None  # "company_specific" | "sector_wide" | "insufficient_data"
    peer_count: int = 0  # other sector stocks with a usable return that day
    peer_universe: int = 0  # other stocks in the sector
    peer_coverage: Optional[float] = None  # peer_count / peer_universe, null if no peers exist
    verdict_basis: str
    peers: List[PeerItem]


class HeatmapSector(BaseModel):
    sector_name: str
    sector_index_symbol: str
    anomaly_count: int
    avg_return_pct: Optional[float] = None
    avg_relative_gap_pct: Optional[float] = None
    anomalies_by_tier: Dict[str, int] = {}


class HeatmapResponse(BaseModel):
    total_anomalies: int
    sectors: List[HeatmapSector]
