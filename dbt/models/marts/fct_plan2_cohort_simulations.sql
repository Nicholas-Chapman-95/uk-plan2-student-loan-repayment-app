-- Set-based monthly Plan 2 borrower cohort simulation mart powering Layer 3 (Malloy)
-- and the Layer 4 'Middle-Earner Trap' Cohort Explorer.
-- Uses the exact same DuckDB scalar macros registered in dbt & DuckDB-WASM.

with active_policy as (
    select
        lower_threshold_gbp::double as active_lower,
        upper_threshold_gbp::double as active_upper,
        min_rate_pct::double as active_rpi_pct,
        pmr_cap_pct::double as active_cap_pct,
        valid_to as active_cap_end_date
    from {{ ref('int_plan2_policy_intervals') }}
    order by valid_from desc
    limit 1
),

grid as (
    select
        row_number() over () as cohort_id,
        b.starting_balance_gbp::double as starting_balance_gbp,
        s.starting_salary_gbp::double as starting_salary_gbp,
        y.repayment_start_year::integer as repayment_start_year,
        g.salary_growth_rate::double as salary_growth_rate,
        tp.threshold_policy,
        os.overpay_strategy,
        os.lump_sum_gbp::double as lump_sum_gbp,
        os.monthly_overpay_gbp::double as monthly_overpay_gbp,
        date '2027-01-01' as sim_start_date,
        make_date(y.repayment_start_year + 30, 4, 1) as write_off_date,
        cast(
            ((y.repayment_start_year + 30) - 2027) * 12 + (4 - 1)
            as integer
        ) as total_months,
        0.035::double as future_rpi_rate,
        0.025::double as future_cpih_rate,
        0.035::double as threshold_growth_rate,
        0.065::double as isa_annual_return,
        power(1.065, 1.0 / 12.0) - 1.0 as isa_monthly_rate,
        ap.active_lower,
        ap.active_upper,
        ap.active_rpi_pct,
        ap.active_cap_pct,
        ap.active_cap_end_date
    from (values (15000), (25000), (35000), (45000), (55000), (65000), (75000), (85000)) as b(starting_balance_gbp)
    cross join (values (25000), (30000), (35000), (40000), (45000), (50000), (55000), (60000), (70000), (80000), (95000), (110000)) as s(starting_salary_gbp)
    cross join (values (2018), (2021), (2024)) as y(repayment_start_year)
    cross join (values (0.025), (0.045), (0.065)) as g(salary_growth_rate)
    cross join (values ('frozen_to_2030'), ('permanent_freeze'), ('indexed_2027')) as tp(threshold_policy)
    cross join (
        values
            ('paye_only', 0.0, 0.0),
            ('lump_10k', 10000.0, 0.0),
            ('monthly_250', 0.0, 250.0)
    ) as os(overpay_strategy, lump_sum_gbp, monthly_overpay_gbp)
    cross join active_policy ap
),

sim as (
    with recursive r(
        cohort_id,
        step_month,
        closing_balance,
        base_closing_balance,
        cum_repaid_nominal,
        cum_repaid_real,
        cum_interest_nominal,
        cum_interest_real,
        base_cum_repaid_nominal,
        base_cum_repaid_real,
        overpay_strategy_isa,
        invest_instead_isa,
        cleared_month,
        base_cleared_month,
        written_off_amount,
        base_written_off_amount,
        final_deflator
    ) as (
        select
            g.cohort_id,
            0 as step_month,
            greatest(0.0::double, g.starting_balance_gbp - least(g.starting_balance_gbp, g.lump_sum_gbp))::double as closing_balance,
            g.starting_balance_gbp::double as base_closing_balance,
            least(g.starting_balance_gbp, g.lump_sum_gbp)::double as cum_repaid_nominal,
            least(g.starting_balance_gbp, g.lump_sum_gbp)::double as cum_repaid_real,
            0.0::double as cum_interest_nominal,
            0.0::double as cum_interest_real,
            0.0::double as base_cum_repaid_nominal,
            0.0::double as base_cum_repaid_real,
            0.0::double as overpay_strategy_isa,
            least(g.starting_balance_gbp, g.lump_sum_gbp)::double as invest_instead_isa,
            case when g.starting_balance_gbp <= g.lump_sum_gbp then 0 else null end::integer as cleared_month,
            null::integer as base_cleared_month,
            0.0::double as written_off_amount,
            0.0::double as base_written_off_amount,
            1.0::double as final_deflator
        from grid g

        union all

        select
            r.cohort_id,
            n.next_step as step_month,
            case when n.is_wo then 0.0 else n.next_act_bal end as closing_balance,
            case when n.is_wo then 0.0 else n.next_base_bal end as base_closing_balance,
            r.cum_repaid_nominal + n.act_paye + n.act_overpay as cum_repaid_nominal,
            r.cum_repaid_real + (n.act_paye + n.act_overpay) / n.next_deflator as cum_repaid_real,
            r.cum_interest_nominal + n.act_interest as cum_interest_nominal,
            r.cum_interest_real + n.act_interest / n.next_deflator as cum_interest_real,
            r.base_cum_repaid_nominal + n.base_paye as base_cum_repaid_nominal,
            r.base_cum_repaid_real + n.base_paye / n.next_deflator as base_cum_repaid_real,
            r.overpay_strategy_isa * (1.0 + g.isa_monthly_rate)
                + greatest(0.0, n.base_paye - n.act_paye)
                + case when n.act_overpay < g.monthly_overpay_gbp and r.base_closing_balance > 0.0 then (g.monthly_overpay_gbp - n.act_overpay) else 0.0 end
                as overpay_strategy_isa,
            r.invest_instead_isa * (1.0 + g.isa_monthly_rate)
                + case when r.base_closing_balance > 0.0 then g.monthly_overpay_gbp else 0.0 end
                as invest_instead_isa,
            coalesce(r.cleared_month, case when n.next_act_bal <= 0.0 and not n.is_wo then n.next_step else null end) as cleared_month,
            coalesce(r.base_cleared_month, case when n.next_base_bal <= 0.0 and not n.is_wo then n.next_step else null end) as base_cleared_month,
            case when n.is_wo then n.next_act_bal else 0.0 end as written_off_amount,
            case when n.is_wo then n.next_base_bal else 0.0 end as base_written_off_amount,
            n.next_deflator as final_deflator
        from r
        inner join grid g on r.cohort_id = g.cohort_id
        cross join lateral (
            select
                r.step_month + 1 as next_step,
                cast(g.sim_start_date + interval (r.step_month + 1) month as date) as next_date,
                case
                    when extract(month from (g.sim_start_date + interval (r.step_month + 1) month)) >= 4
                    then extract(year from (g.sim_start_date + interval (r.step_month + 1) month))
                    else extract(year from (g.sim_start_date + interval (r.step_month + 1) month)) - 1
                end::integer as next_tax_year,
                (r.step_month + 1 = g.total_months) as is_wo
        ) dt
        cross join lateral (
            select
                g.starting_salary_gbp * power(1.0 + g.salary_growth_rate, floor((dt.next_step - 1) / 12.0)) as next_salary,
                plan2_projected_threshold(g.active_lower, dt.next_tax_year, g.threshold_policy, g.threshold_growth_rate) as next_lower,
                plan2_projected_threshold(g.active_upper, dt.next_tax_year, g.threshold_policy, g.threshold_growth_rate) as next_upper,
                power(1.0 + g.future_cpih_rate, dt.next_step / 12.0) as next_deflator
        ) bv
        cross join lateral (
            select
                case
                    when dt.next_date <= g.active_cap_end_date then
                        plan2_effective_interest_rate_pct(
                            bv.next_salary, bv.next_lower, bv.next_upper, g.active_rpi_pct, g.active_cap_pct
                        )
                    else
                        plan2_effective_interest_rate_pct(
                            bv.next_salary, bv.next_lower, bv.next_upper, g.future_rpi_rate * 100.0, null
                        )
                end as next_rate_pct,
                plan2_monthly_paye_repayment(bv.next_salary / 12.0, bv.next_lower) as scheduled_paye
        ) rv
        cross join lateral (
            select
                case when r.closing_balance > 0.0 then r.closing_balance * (rv.next_rate_pct / 100.0 / 12.0) else 0.0 end as act_interest,
                case when r.base_closing_balance > 0.0 then r.base_closing_balance * (rv.next_rate_pct / 100.0 / 12.0) else 0.0 end as base_interest
        ) iv
        cross join lateral (
            select
                case when r.closing_balance <= 0.0 then 0.0 else least(r.closing_balance + iv.act_interest, rv.scheduled_paye) end as act_paye,
                case when r.base_closing_balance <= 0.0 then 0.0 else least(r.base_closing_balance + iv.base_interest, rv.scheduled_paye) end as base_paye
        ) pv
        cross join lateral (
            select
                case
                    when r.closing_balance <= 0.0 then 0.0
                    else least(greatest(0.0, r.closing_balance + iv.act_interest - pv.act_paye), g.monthly_overpay_gbp)
                end as act_overpay
        ) ov
        cross join lateral (
            select
                dt.next_step,
                dt.is_wo,
                bv.next_deflator,
                iv.act_interest,
                iv.base_interest,
                pv.act_paye,
                pv.base_paye,
                ov.act_overpay,
                greatest(0.0, r.closing_balance + iv.act_interest - pv.act_paye - ov.act_overpay) as next_act_bal,
                greatest(0.0, r.base_closing_balance + iv.base_interest - pv.base_paye) as next_base_bal
        ) n
        where r.step_month < g.total_months
    )
    select * from r
)

select
    g.cohort_id,
    g.starting_balance_gbp,
    g.starting_salary_gbp,
    g.repayment_start_year,
    round(g.salary_growth_rate * 100.0, 1) as salary_growth_pct,
    g.threshold_policy,
    g.overpay_strategy,
    g.lump_sum_gbp,
    g.monthly_overpay_gbp,
    g.write_off_date,
    g.total_months as months_to_write_off_horizon,
    (s.cleared_month is not null) as clears_before_write_off,
    (s.base_cleared_month is not null) as baseline_clears_before_write_off,
    round(coalesce(s.cleared_month, g.total_months) / 12.0, 2) as years_to_resolution,
    case when s.cleared_month is not null then round(s.cleared_month / 12.0, 2) end as years_to_clear,
    round(s.cum_repaid_nominal, 2) as total_repaid_nominal_gbp,
    round(s.cum_repaid_real, 2) as total_repaid_real_gbp,
    round(s.cum_interest_nominal, 2) as total_interest_nominal_gbp,
    round(s.cum_interest_real, 2) as total_interest_real_gbp,
    round(s.written_off_amount, 2) as written_off_nominal_gbp,
    round(s.written_off_amount / s.final_deflator, 2) as written_off_real_gbp,
    round(s.base_cum_repaid_real, 2) as baseline_repaid_real_gbp,
    round(s.overpay_strategy_isa / s.final_deflator, 2) as overpay_isa_real_gbp,
    round(s.invest_instead_isa / s.final_deflator, 2) as invest_instead_isa_real_gbp,
    round((s.overpay_strategy_isa - s.invest_instead_isa) / s.final_deflator, 2) as net_wealth_delta_real_gbp,
    round((s.overpay_strategy_isa - s.invest_instead_isa), 2) as net_wealth_delta_nominal_gbp,
    case
        when g.overpay_strategy = 'paye_only' then null
        when (s.overpay_strategy_isa - s.invest_instead_isa) > 0 then true
        else false
    end as overpay_beats_isa,
    round(s.cum_repaid_real / nullif(g.starting_balance_gbp, 0), 3) as real_repayment_multiple
from sim s
inner join grid g
    on s.cohort_id = g.cohort_id
    and s.step_month = g.total_months
order by g.cohort_id
