with rates as (

    select
        plan_code,
        valid_from,
        valid_to,
        -- Academic year starts 1 September and references March RPI of that academic start year
        case
            when extract(month from valid_from) >= 9
            then make_date(cast(extract(year from valid_from) as integer), 3, 1)
            else make_date(cast(extract(year from valid_from) as integer) - 1, 3, 1)
        end as reference_march_date,
        min_rate_pct,
        max_rate_pct,
        uncapped_max_rate_pct,
        pmr_cap_pct,
        rate_type,
        is_pmr_capped,
        source_section,
        source_url,
        source_updated_at
    from {{ ref('stg_govuk__plan2_interest_rates') }}

),

march_rpi as (

    select
        period_date,
        rpi_yoy_pct as march_rpi_pct
    from {{ ref('int_ons__macro_monthly_pivoted') }}
    where calendar_month = 3

),

enriched as (

    select
        r.plan_code,
        r.valid_from,
        r.valid_to,
        r.reference_march_date,
        m.march_rpi_pct,
        r.min_rate_pct,
        r.max_rate_pct,
        coalesce(r.uncapped_max_rate_pct, round(m.march_rpi_pct + 3.0, 2)) as uncapped_max_rate_pct,
        r.pmr_cap_pct,
        r.rate_type,
        r.is_pmr_capped,
        case
            when r.is_pmr_capped and r.min_rate_pct = r.max_rate_pct then 'Flat PMR Cap (Cap < RPI)'
            when r.is_pmr_capped and r.min_rate_pct < r.max_rate_pct then 'Sliding-Scale PMR Cap'
            else 'Uncapped (RPI to RPI+3%)'
        end as cap_regime,
        case
            when r.is_pmr_capped then round(
                greatest(0.0, coalesce(r.uncapped_max_rate_pct, m.march_rpi_pct + 3.0) - r.max_rate_pct),
                2
            )
            else 0.0
        end as pmr_max_rate_saving_pp,
        r.source_section,
        r.source_url,
        r.source_updated_at
    from rates r
    left join march_rpi m
        on r.reference_march_date = m.period_date

)

select * from enriched
