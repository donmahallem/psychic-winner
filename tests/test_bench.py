"""Tests for shape benchmark ingestion, outlier leads, expected-slow suppression, and regressions."""


def test_bench_ingest_outliers_suppression_and_regressions(client):
    http, _, _ = client
    # First commit: one fast shape, one slow outlier
    r1 = http.post(
        "/api/bench/ingest",
        json={
            "commit_sha": "aaa111",
            "suite": "gates",
            "slow_ms_threshold": 500.0,
            "slow_work_threshold": 200_000,
            "samples": [
                {
                    "case_name": "fast_box.rhai",
                    "params_key": "default",
                    "mode": "sample",
                    "outcome": "clean",
                    "wall_ms": 25.0,
                    "work": 15_000,
                    "faces": 6,
                    "edges": 12,
                    "script_path": "crates/scx-lab/cases/fast_box.rhai",
                },
                {
                    "case_name": "slow_spindles.rhai",
                    "params_key": "shape=stars",
                    "mode": "sample",
                    "outcome": "clean",
                    "wall_ms": 1400.0,
                    "work": 800_000,
                    "faces": 24,
                    "script_path": "crates/scx-lab/cases/slow_spindles.rhai",
                },
            ],
        },
    )
    assert r1.status_code == 200, r1.text
    d1 = r1.json()
    assert d1["recorded"] == 2
    assert d1["leads_emitted"] == 1
    assert d1["regressions"] == []

    # Verify runs endpoint sorts slowest first and computes derived metrics
    runs = http.get("/api/bench/runs?commit_sha=aaa111&sort=wall_ms").json()
    assert len(runs) == 2
    assert runs[0]["case_name"] == "slow_spindles.rhai"
    assert runs[0]["us_per_work"] == round((1400.0 * 1000.0) / 800_000, 4)

    # Mark the slow shape's Lead as expected_slow via existing /expect-slow flow
    leads = http.get("/api/leads?status=new").json()
    bench_lead = next(x for x in leads if x["fingerprint"] == "bench:slow_spindles.rhai:shape=stars:sample")
    b = http.post(
        f"/api/leads/{bench_lead['id']}/expect-slow",
        json={"max_seconds": 3.0, "reason": "Known heavy boolean star"},
    )
    assert b.status_code == 200, b.text

    # Second commit: slow_spindles stays within ceiling (suppressed!), fast_box regresses 4x in work & wall
    r2 = http.post(
        "/api/bench/ingest",
        json={
            "commit_sha": "bbb222",
            "suite": "gates",
            "slow_ms_threshold": 500.0,
            "slow_work_threshold": 200_000,
            "samples": [
                {
                    "case_name": "fast_box.rhai",
                    "params_key": "default",
                    "mode": "sample",
                    "outcome": "clean",
                    "wall_ms": 220.0,
                    "work": 60_000,
                    "faces": 6,
                },
                {
                    "case_name": "slow_spindles.rhai",
                    "params_key": "shape=stars",
                    "mode": "sample",
                    "outcome": "clean",
                    "wall_ms": 1420.0,
                    "work": 805_000,
                    "faces": 24,
                },
            ],
        },
    )
    assert r2.status_code == 200, r2.text
    d2 = r2.json()
    assert d2["suppressed_expected_slow"] == 1
    assert d2["leads_emitted"] == 1  # fast_box regression
    assert len(d2["regressions"]) == 1
    assert d2["regressions"][0]["case_name"] == "fast_box.rhai"

    # Regression comparison API
    reg = http.get("/api/bench/regressions?commit_sha=bbb222&base_commit=aaa111").json()
    assert len(reg["regressions"]) == 1
    assert reg["regressions"][0]["work_ratio"] == 4.0
