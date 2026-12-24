"""Direct DuckDB invariant & edge-case tests for single-file dbt Plan 2 macros."""

from __future__ import annotations

import sys
from pathlib import Path

import duckdb

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(REPO_ROOT / "dbt" / "scripts"))

from export_artifacts import DBT_PLAN2_MACROS_DIR, PLAN2_MACRO_ORDER, bundle_plan2_macros

REGISTER_MACRO = REPO_ROOT / "dbt" / "macros" / "register_plan2_macros.sql"
EXPORTED_BUNDLE = REPO_ROOT / "web" / "public" / "data" / "plan2_macros.sql"


def _con() -> duckdb.DuckDBPyConnection:
    con = duckdb.connect(":memory:")
    con.execute(bundle_plan2_macros())
    return con


def test_every_plan2_macro_file_is_registered_and_exported() -> None:
    on_disk = sorted(p.stem for p in DBT_PLAN2_MACROS_DIR.glob("*.sql"))
    assert on_disk == sorted(PLAN2_MACRO_ORDER)
    register_sql = REGISTER_MACRO.read_text(encoding="utf-8")
    for name in PLAN2_MACRO_ORDER:
        assert f"ddl_{name}()" in register_sql
    if EXPORTED_BUNDLE.exists():
        assert EXPORTED_BUNDLE.read_text(encoding="utf-8") == bundle_plan2_macros()


def test_scalar_null_and_degenerate_threshold_guards() -> None:
    con = _con()
    assert con.execute("SELECT plan2_effective_interest_rate_pct(50000, 29385, 52885, NULL, 6.0)").fetchone()[0] is None
    assert con.execute("SELECT plan2_uncapped_interest_rate_pct(50000, 30000, 30000, 4.1)").fetchone()[0] == 7.1
    assert con.execute("SELECT plan2_uncapped_interest_rate_pct(25000, 30000, 30000, 4.1)").fetchone()[0] == 4.1


def test_simulate_in_study_borrower_pays_zero_paye_until_april_after_graduation() -> None:
    con = _con()
    rows = con.execute(
        """
        SELECT step_month, month_date, paye_repayment, annual_interest_rate_pct
        FROM simulate_plan2_monthly(
            45000, 50000, 2028, DATE '2026-12-01', 0.031, 0.034, 0.025,
            'frozen_to_2030', 0.031, 0.0, 0.0, 29385, 52885, 4.1, 6.0, DATE '2027-08-31'
        )
        WHERE step_month BETWEEN 1 AND 30
        ORDER BY step_month
        """
    ).fetchall()
    pre = [r for r in rows if str(r[1]) < "2029-04-01"]
    post = [r for r in rows if str(r[1]) >= "2029-04-01"]
    assert pre and all(r[2] == 0.0 for r in pre)
    assert post and post[0][2] > 0.0


def test_simulate_expired_loan_zeroes_balance_and_skips_lump_sum() -> None:
    con = _con()
    row = con.execute(
        """
        SELECT closing_balance, base_closing_balance, voluntary_overpayment, written_off_amount, is_write_off_month
        FROM simulate_plan2_monthly(
            45000, 50000, 1990, DATE '2026-12-01', 0.031, 0.034, 0.025,
            'frozen_to_2030', 0.031, 10000.0, 200.0, 29385, 52885, 4.1, 6.0, DATE '2027-08-31'
        )
        """
    ).fetchone()
    assert row == (0.0, 0.0, 0.0, 45000.0, True)


def test_simulate_accounting_identity_and_null_cap_end_date() -> None:
    con = _con()
    rows = con.execute(
        """
        SELECT step_month, opening_balance, interest_added, paye_repayment, voluntary_overpayment, written_off_amount, closing_balance
        FROM simulate_plan2_monthly(
            22000, 76000, 2018, DATE '2026-12-01', 0.031, 0.034, 0.025,
            'frozen_to_2030', 0.031, 5000.0, 100.0, 29385, 52885, 4.1, NULL, NULL
        )
        ORDER BY step_month
        """
    ).fetchall()
    assert len(rows) > 10
    for step, opening, interest, paye, vol, wiped, closing in rows:
        lhs = round(opening + interest - paye - vol - wiped, 2)
        assert abs(lhs - closing) <= 0.03, f"Balance identity drift at step {step}: {lhs} vs {closing}"
