with govuk_thresholds as (

    select * from {{ ref('stg_govuk__plan2_thresholds') }}

),

historical_upper as (

    select
        cast(plan_code as varchar) as plan_code,
        cast(valid_from as date) as valid_from,
        cast(valid_to as date) as valid_to,
        cast(upper_threshold_gbp as integer) as seeded_upper_threshold_gbp,
        cast(source_citation as varchar) as upper_threshold_citation
    from {{ ref('seed_plan2_upper_thresholds_historical') }}

),

enriched as (

    select
        t.plan_code,
        t.valid_from,
        t.valid_to,
        t.lower_threshold_gbp,
        coalesce(t.upper_threshold_gbp, h.seeded_upper_threshold_gbp) as upper_threshold_gbp,
        t.monthly_threshold_gbp,
        t.weekly_threshold_gbp,
        t.source_section,
        t.source_url,
        coalesce(
            case when t.upper_threshold_gbp is not null then 'GOV.UK live guidance' end,
            h.upper_threshold_citation
        ) as upper_threshold_source,
        t.source_updated_at
    from govuk_thresholds t
    left join historical_upper h
        on t.plan_code = h.plan_code
        and t.valid_from = h.valid_from

)

select *
from enriched
order by valid_from
