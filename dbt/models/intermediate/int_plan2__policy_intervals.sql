with intervals as (

    select * from {{ ref('int_plan2__policy_dates') }}

),

rates as (

    select * from {{ ref('int_plan2__interest_rates_enriched') }}

),

thresholds as (

    select * from {{ ref('int_plan2__thresholds_enriched') }}

),

-- Latest known threshold covers only post-latest-tax-year windows (never backfills missing historical gaps)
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
        case
            when i.valid_from < date '2016-04-06' then null
            when t.lower_threshold_gbp is not null then t.lower_threshold_gbp
            when i.valid_from > lt.valid_to then lt.lower_threshold_gbp
            else null
        end as lower_threshold_gbp,
        case
            when i.valid_from < date '2016-04-06' then null
            when t.upper_threshold_gbp is not null then t.upper_threshold_gbp
            when i.valid_from > lt.valid_to then lt.upper_threshold_gbp
            else null
        end as upper_threshold_gbp,
        case
            when i.valid_from < date '2016-04-06' then null
            when t.monthly_threshold_gbp is not null then t.monthly_threshold_gbp
            when i.valid_from > lt.valid_to then lt.monthly_threshold_gbp
            else null
        end as monthly_threshold_gbp,
        case
            when i.valid_from < date '2016-04-06' then null
            when t.lower_threshold_gbp is null and i.valid_from > lt.valid_to then true
            else false
        end as is_threshold_carried_forward,
        r.reference_march_date,
        r.march_rpi_pct,
        r.min_rate_pct,
        r.max_rate_pct,
        r.uncapped_max_rate_pct,
        r.pmr_cap_pct,
        r.rate_type,
        r.is_pmr_capped,
        r.cap_regime,
        r.pmr_max_rate_saving_pp,
        -- Bounded legislated multi-year freeze windows (2021–2025 at £27,295 and 2026–2030 at £29,385)
        case
            when i.valid_from between date '2021-04-06' and date '2025-04-05' then true
            when i.valid_from between date '2026-04-06' and date '2030-04-05' then true
            else false
        end as is_threshold_freeze_era,
        r.source_url as interest_source_url,
        case
            when i.valid_from < date '2016-04-06' then null
            when t.source_url is not null then t.source_url
            when i.valid_from > lt.valid_to then lt.source_url
            else null
        end as threshold_source_url
    from intervals i
    inner join rates r
        on i.valid_from >= r.valid_from
        and i.valid_to <= r.valid_to
    left join thresholds t
        on i.valid_from >= t.valid_from
        and i.valid_to <= t.valid_to
    cross join latest_threshold lt

)

select * from joined
