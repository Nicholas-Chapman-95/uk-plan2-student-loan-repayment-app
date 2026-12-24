with interest_bounds as (

    select valid_from as boundary_date from {{ ref('int_plan2__interest_rates_enriched') }}
    union
    select valid_to + interval 1 day as boundary_date from {{ ref('int_plan2__interest_rates_enriched') }}

),

threshold_bounds as (

    select valid_from as boundary_date from {{ ref('int_plan2__thresholds_enriched') }}
    union
    select valid_to + interval 1 day as boundary_date from {{ ref('int_plan2__thresholds_enriched') }}

),

rate_span as (

    select
        min(valid_from) as min_date,
        max(valid_to) + interval 1 day as max_exclusive_date
    from {{ ref('int_plan2__interest_rates_enriched') }}

),

all_bounds as (

    select boundary_date from interest_bounds
    union
    select boundary_date from threshold_bounds

),

bounded as (

    select distinct cast(b.boundary_date as date) as boundary_date
    from all_bounds b
    cross join rate_span s
    where b.boundary_date >= s.min_date
      and b.boundary_date <= s.max_exclusive_date

),

intervals as (

    select
        boundary_date as valid_from,
        cast(lead(boundary_date) over (order by boundary_date) - interval 1 day as date) as valid_to
    from bounded

)

select
    row_number() over (order by valid_from) as interval_seq,
    valid_from,
    valid_to,
    datediff('day', valid_from, valid_to) + 1 as duration_days
from intervals
where valid_to is not null
order by valid_from
