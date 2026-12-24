-- Asserts SCD Type 2 policy intervals have zero gaps, zero overlaps, and valid_to >= valid_from
with ordered as (

    select
        interval_seq,
        valid_from,
        valid_to,
        lag(valid_to) over (order by valid_from) as prev_valid_to
    from {{ ref('dim_plan2_policy_intervals') }}

)

select *
from ordered
where valid_to < valid_from
   or (prev_valid_to is not null and valid_from != prev_valid_to + interval 1 day)
