{% macro register_plan2_duckdb_macros() %}
{% if execute %}
  {# Single source of truth: registers every DuckDB macro defined in dbt/macros/plan2/*.sql #}
  {% set ddl_statements = [
      ddl_plan2_uncapped_interest_rate_pct(),
      ddl_plan2_effective_interest_rate_pct(),
      ddl_plan2_monthly_paye_repayment(),
      ddl_plan2_projected_threshold(),
      ddl_simulate_plan2_monthly(),
  ] %}
  {% for stmt in ddl_statements %}
    {% do run_query(stmt) %}
  {% endfor %}
{% endif %}
{% endmacro %}
