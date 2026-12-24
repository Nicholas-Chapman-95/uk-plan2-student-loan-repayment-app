with intervals as (
    select * from {{ ref('int_plan2_policy_dates') }}
),

rates as (
    select * from {{ ref('stg_govuk_plan2_interest_rates') }}
),

thresholds as (
    select * from {{ ref('stg_govuk_plan2_thresholds') }}
),

-- Latest known threshold covers the active tax year plus any months until the next April reset
latest_threshold as (
    select *
    from thresholds
    order by valid_from desc
    limit 1
),

joined as (
    select
        i.interval_seq,
        'plan_2'::varchar as plan_code,
        i.valid_from,
        i.valid_to,
        i.duration_days,
        (i.valid_from >= date '2016-04-06') as is_repayment_era_active,
        -- Thresholds (null during pre-repayment 2012–2016 study-only period; carries latest into post-Apr window if rate extends to Aug)
        case
            when i.valid_from < date '2016-04-06' then null
            else coalesce(t.lower_threshold_gbp, lt.lower_threshold_gbp)
        end as lower_threshold_gbp,
        case
            when i.valid_from < date '2016-04-06' then null
            else coalesce(t.upper_threshold_gbp, lt.upper_threshold_gbp)
        end as upper_threshold_gbp,
        case
            when i.valid_from < date '2016-04-06' then null
            else coalesce(t.monthly_threshold_gbp, lt.monthly_threshold_gbp)
        end as monthly_threshold_gbp,
        case
            when i.valid_from < date '2016-04-06' then null
            when t.lower_threshold_gbp is null then true
            else false
        end as is_threshold_carried_forward,
        -- Interest rates & PMR cap rules
        r.reference_march_date,
        r.march_rpi_pct,
        r.min_rate_pct,
        r.max_rate_pct,
        r.uncapped_max_rate_pct,
        r.pmr_cap_pct,
        r.rate_type,
        r.is_pmr_capped,
        r.pmr_max_rate_saving_pp,
        -- Flag known multi-year freeze windows (2021–2025 freeze at £27,295 and 2026–2030 legislated freeze at £29,385)
        case
            when i.valid_from between date '2021-04-06' and date '2025-04-05' then true
            when i.valid_from >= date '2026-04-06' then true
            else false
        end as is_threshold_freeze_era,
        r.source_url as interest_source_url,
        coalesce(t.source_url, lt.source_url) as threshold_source_url
    from intervals i
    inner join rates r
        on i.valid_from >= r.valid_from
        and i.valid_to <= r.valid_to
    left join thresholds t
        on i.valid_from >= t.valid_from
        and i.valid_to <= t.valid_to
    cross join latest_threshold lt
)

select *
from joined
order by valid_from
