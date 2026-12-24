-- Fails if any gap or overlap exists in int_plan2_policy_intervals
with ordered as (
    select
        interval_seq,
        valid_from,
        valid_to,
        lag(valid_to) over (order by valid_from) as prev_valid_to
    from {{ ref('int_plan2_policy_intervals') }}
)

select *
from ordered
where valid_to < valid_from
   or (prev_valid_to is not null and cast(prev_valid_to + interval 1 day as date) != valid_from)
