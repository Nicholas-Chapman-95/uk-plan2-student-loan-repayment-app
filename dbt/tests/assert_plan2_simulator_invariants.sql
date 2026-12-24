-- Verifies core accounting & statutory invariants of simulate_plan2_monthly() directly inside dbt build:
--   1. Balance identity holds every month: opening + interest - paye - voluntary - written_off == closing (within £0.03 rounding)
--   2. In-study borrowers (before April following graduation) pay £0 PAYE
--   3. Already-expired loans zero out cleanly without charging a lump sum
with active_run as (
    select *
    from simulate_plan2_monthly(
        22000, 76000, 2018, DATE '2026-12-01', 0.031, 0.034, 0.025,
        'frozen_to_2030', 0.031, 5000.0, 100.0, 29385, 52885, 4.1, 6.0, DATE '2027-08-31'
    )
),

in_study_run as (
    select *
    from simulate_plan2_monthly(
        45000, 50000, 2028, DATE '2026-12-01', 0.031, 0.034, 0.025,
        'frozen_to_2030', 0.031, 0.0, 0.0, 29385, 52885, 4.1, 6.0, DATE '2027-08-31'
    )
),

expired_run as (
    select *
    from simulate_plan2_monthly(
        45000, 50000, 1990, DATE '2026-12-01', 0.031, 0.034, 0.025,
        'frozen_to_2030', 0.031, 10000.0, 200.0, 29385, 52885, 4.1, 6.0, DATE '2027-08-31'
    )
),

violations as (
    select
        'balance_identity' as violation_type,
        step_month::varchar as detail
    from active_run
    where abs(round(opening_balance + interest_added - paye_repayment - voluntary_overpayment - written_off_amount, 2) - closing_balance) > 0.03

    union all

    select
        'in_study_paye_nonzero' as violation_type,
        month_date::varchar as detail
    from in_study_run
    where month_date < DATE '2029-04-01'
      and paye_repayment != 0.0

    union all

    select
        'expired_loan_misapplied' as violation_type,
        closing_balance::varchar as detail
    from expired_run
    where closing_balance != 0.0
       or voluntary_overpayment != 0.0
       or written_off_amount != 45000.0
       or not is_write_off_month
)

select * from violations
