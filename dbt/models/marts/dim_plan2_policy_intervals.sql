with intervals as (

    select * from {{ ref('int_plan2__policy_intervals') }}

),

markers as (

    select
        max(interval_seq) as max_interval_seq,
        max(case when current_date between valid_from and valid_to then interval_seq end) as current_interval_seq
    from intervals

),

final as (

    select
        i.interval_seq,
        i.plan_code,
        i.valid_from,
        i.valid_to,
        i.duration_days,
        i.is_repayment_era_active,
        i.lower_threshold_gbp,
        i.upper_threshold_gbp,
        i.monthly_threshold_gbp,
        i.is_threshold_carried_forward,
        i.reference_march_date,
        i.march_rpi_pct,
        i.min_rate_pct,
        i.max_rate_pct,
        i.uncapped_max_rate_pct,
        i.pmr_cap_pct,
        i.rate_type,
        i.is_pmr_capped,
        i.cap_regime,
        i.pmr_max_rate_saving_pp,
        i.is_threshold_freeze_era,
        (i.interval_seq = coalesce(m.current_interval_seq, m.max_interval_seq)) as is_current_interval,
        (i.interval_seq = m.max_interval_seq) as is_latest_interval,
        i.interest_source_url,
        i.threshold_source_url
    from intervals i
    cross join markers m

)

select *
from final
order by valid_from
