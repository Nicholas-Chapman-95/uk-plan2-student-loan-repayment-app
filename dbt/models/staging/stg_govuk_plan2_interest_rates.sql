with raw_rates as (
    select
        cast(plan_code as varchar) as plan_code,
        cast(valid_from as date) as valid_from,
        cast(valid_to as date) as valid_to,
        cast(min_rate_pct as double) as min_rate_pct,
        cast(max_rate_pct as double) as max_rate_pct,
        cast(uncapped_max_rate_pct as double) as uncapped_max_rate_pct,
        cast(pmr_cap_pct as double) as pmr_cap_pct,
        cast(rate_type as varchar) as rate_type,
        cast(is_pmr_capped as boolean) as is_pmr_capped,
        cast(source_section as varchar) as source_section,
        cast(source_url as varchar) as source_url,
        cast(source_updated_at as varchar) as source_updated_at,
        -- Academic year starts 1 September; uses March RPI of that academic start year
        case
            when extract(month from cast(valid_from as date)) >= 9
            then make_date(cast(extract(year from cast(valid_from as date)) as integer), 3, 1)
            else make_date(cast(extract(year from cast(valid_from as date)) as integer) - 1, 3, 1)
        end as reference_march_date
    from read_parquet('../data/normalized/raw_govuk_plan2_interest_rates.parquet')
),

march_rpi as (
    select
        period_date,
        rpi_yoy_pct as march_rpi_pct
    from {{ ref('stg_ons_macro_monthly') }}
    where month = 3
)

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
        when r.is_pmr_capped then round(
            greatest(0.0, coalesce(r.uncapped_max_rate_pct, m.march_rpi_pct + 3.0) - r.max_rate_pct),
            2
        )
        else 0.0
    end as pmr_max_rate_saving_pp,
    r.source_section,
    r.source_url,
    r.source_updated_at
from raw_rates r
left join march_rpi m
    on r.reference_march_date = m.period_date
order by r.valid_from
