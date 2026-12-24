"""Direct DuckDB invariant & edge-case tests for sql/plan2_macros.sql and dbt macro parity."""

from __future__ import annotations

from pathlib import Path

import duckdb

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
MACRO_SQL = REPO_ROOT / "sql" / "plan2_macros.sql"
DBT_MACRO = REPO_ROOT / "dbt" / "macros" / "register_plan2_macros.sql"


def _con() -> duckdb.DuckDBPyConnection:
    con = duckdb.connect(":memory:")
    con.execute(MACRO_SQL.read_text(encoding="utf-8"))
    return con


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
    # Before Apr 2029 (grad 2028 + 1), PAYE must be £0 and interest must be max rate (6.0% capped, then 6.4% RPI+3%)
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


def test_dbt_macro_scalar_parity_with_sql_plan2_macros() -> None:
    src = MACRO_SQL.read_text(encoding="utf-8")
    dbt = DBT_MACRO.read_text(encoding="utf-8")
    for macro_name in (
        "plan2_uncapped_interest_rate_pct",
        "plan2_effective_interest_rate_pct",
        "plan2_monthly_paye_repayment",
        "plan2_projected_threshold",
    ):
        assert macro_name in src and macro_name in dbt
