with raw_thresholds as (
    select
        cast(plan_code as varchar) as plan_code,
        cast(valid_from as date) as valid_from,
        cast(valid_to as date) as valid_to,
        cast(lower_threshold_gbp as integer) as lower_threshold_gbp,
        cast(upper_threshold_gbp as integer) as scraped_upper_threshold_gbp,
        cast(monthly_threshold_gbp as integer) as monthly_threshold_gbp,
        cast(weekly_threshold_gbp as integer) as weekly_threshold_gbp,
        cast(source_section as varchar) as source_section,
        cast(source_url as varchar) as source_url,
        cast(source_updated_at as varchar) as source_updated_at
    from read_parquet('../data/normalized/raw_govuk_plan2_thresholds.parquet')
),

historical_upper as (
    select
        cast(plan_code as varchar) as plan_code,
        cast(valid_from as date) as valid_from,
        cast(valid_to as date) as valid_to,
        cast(upper_threshold_gbp as integer) as seeded_upper_threshold_gbp,
        cast(source_citation as varchar) as upper_threshold_citation
    from {{ ref('seed_plan2_upper_thresholds_historical') }}
)

select
    r.plan_code,
    r.valid_from,
    r.valid_to,
    r.lower_threshold_gbp,
    coalesce(r.scraped_upper_threshold_gbp, h.seeded_upper_threshold_gbp) as upper_threshold_gbp,
    r.monthly_threshold_gbp,
    r.weekly_threshold_gbp,
    r.source_section,
    r.source_url,
    coalesce(
        case when r.scraped_upper_threshold_gbp is not null then 'GOV.UK live guidance' end,
        h.upper_threshold_citation
    ) as upper_threshold_source,
    r.source_updated_at
from raw_thresholds r
left join historical_upper h
    on r.plan_code = h.plan_code
    and r.valid_from = h.valid_from
order by r.valid_from
